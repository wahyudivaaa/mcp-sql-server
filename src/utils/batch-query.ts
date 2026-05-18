/**
 * Batch Query Execution Utility
 * Executes multiple queries in a single batch operation
 */

import { executeQuery as dbExecuteQuery, getConnection } from '../db/connection.js';
import { validateQuery } from './query-validator.js';
import sql from 'mssql';

export interface BatchQueryItem {
  id: string;
  query: string;
  params?: Record<string, unknown>;
}

export interface BatchQueryResult {
  id: string;
  success: boolean;
  data?: Record<string, unknown>[];
  rowsAffected?: number;
  executionTimeMs: number;
  error?: string;
}

export interface BatchExecutionResult {
  totalQueries: number;
  successCount: number;
  errorCount: number;
  totalExecutionTimeMs: number;
  results: BatchQueryResult[];
}

export interface BatchOptions {
  stopOnError?: boolean;
  validateQueries?: boolean;
  allowWrite?: boolean;
  maxConcurrent?: number;
  timeoutMs?: number;
}

/**
 * Execute multiple queries in sequence
 */
export async function executeBatchSequential(
  queries: BatchQueryItem[],
  options: BatchOptions = {}
): Promise<BatchExecutionResult> {
  const {
    stopOnError = false,
    validateQueries = true,
    allowWrite = false
  } = options;

  const startTime = Date.now();
  const results: BatchQueryResult[] = [];
  let successCount = 0;
  let errorCount = 0;

  for (const item of queries) {
    const queryStart = Date.now();

    try {
      // Validate query if enabled
      if (validateQueries) {
        const validation = validateQuery(item.query, allowWrite);
        if (!validation.isValid) {
          throw new Error(`Validation failed: ${validation.error}`);
        }
      }

      const result = await dbExecuteQuery(item.query);

      results.push({
        id: item.id,
        success: true,
        data: result.recordset as Record<string, unknown>[],
        rowsAffected: result.rowsAffected[0] || result.recordset.length,
        executionTimeMs: Date.now() - queryStart
      });

      successCount++;

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);

      results.push({
        id: item.id,
        success: false,
        error: errorMessage,
        executionTimeMs: Date.now() - queryStart
      });

      errorCount++;

      if (stopOnError) {
        break;
      }
    }
  }

  return {
    totalQueries: queries.length,
    successCount,
    errorCount,
    totalExecutionTimeMs: Date.now() - startTime,
    results
  };
}

/**
 * Execute multiple queries in parallel (with concurrency limit)
 */
export async function executeBatchParallel(
  queries: BatchQueryItem[],
  options: BatchOptions = {}
): Promise<BatchExecutionResult> {
  const {
    validateQueries = true,
    allowWrite = false,
    maxConcurrent = 5
  } = options;

  const startTime = Date.now();
  const results: BatchQueryResult[] = [];

  // Process in chunks based on maxConcurrent
  for (let i = 0; i < queries.length; i += maxConcurrent) {
    const chunk = queries.slice(i, i + maxConcurrent);

    const chunkResults = await Promise.all(
      chunk.map(async (item) => {
        const queryStart = Date.now();

        try {
          if (validateQueries) {
            const validation = validateQuery(item.query, allowWrite);
            if (!validation.isValid) {
              throw new Error(`Validation failed: ${validation.error}`);
            }
          }

          const result = await dbExecuteQuery(item.query);

          return {
            id: item.id,
            success: true,
            data: result.recordset as Record<string, unknown>[],
            rowsAffected: result.rowsAffected[0] || result.recordset.length,
            executionTimeMs: Date.now() - queryStart
          };

        } catch (error) {
          return {
            id: item.id,
            success: false,
            error: error instanceof Error ? error.message : String(error),
            executionTimeMs: Date.now() - queryStart
          };
        }
      })
    );

    results.push(...chunkResults);
  }

  const successCount = results.filter(r => r.success).length;
  const errorCount = results.filter(r => !r.success).length;

  return {
    totalQueries: queries.length,
    successCount,
    errorCount,
    totalExecutionTimeMs: Date.now() - startTime,
    results
  };
}

/**
 * Execute queries within a transaction
 */
export async function executeBatchTransaction(
  queries: BatchQueryItem[],
  options: BatchOptions = {}
): Promise<BatchExecutionResult> {
  const {
    validateQueries = true,
    allowWrite = true // Transactions typically involve writes
  } = options;

  const startTime = Date.now();
  const results: BatchQueryResult[] = [];
  let successCount = 0;
  let errorCount = 0;

  const pool = await getConnection();
  const transaction = new sql.Transaction(pool);

  try {
    await transaction.begin();

    for (const item of queries) {
      const queryStart = Date.now();

      try {
        if (validateQueries) {
          const validation = validateQuery(item.query, allowWrite);
          if (!validation.isValid) {
            throw new Error(`Validation failed: ${validation.error}`);
          }
        }

        const request = new sql.Request(transaction);
        const result = await request.query(item.query);

        results.push({
          id: item.id,
          success: true,
          data: result.recordset as Record<string, unknown>[],
          rowsAffected: result.rowsAffected[0] || result.recordset.length,
          executionTimeMs: Date.now() - queryStart
        });

        successCount++;

      } catch (error) {
        // Rollback on any error
        await transaction.rollback();

        results.push({
          id: item.id,
          success: false,
          error: error instanceof Error ? error.message : String(error),
          executionTimeMs: Date.now() - queryStart
        });

        errorCount++;

        // Mark remaining queries as skipped
        const remainingIndex = queries.indexOf(item) + 1;
        for (let i = remainingIndex; i < queries.length; i++) {
          results.push({
            id: queries[i].id,
            success: false,
            error: 'Skipped due to previous error (transaction rolled back)',
            executionTimeMs: 0
          });
          errorCount++;
        }

        return {
          totalQueries: queries.length,
          successCount,
          errorCount,
          totalExecutionTimeMs: Date.now() - startTime,
          results
        };
      }
    }

    // Commit if all successful
    await transaction.commit();

  } catch (error) {
    // Handle transaction-level errors
    try {
      await transaction.rollback();
    } catch {
      // Ignore rollback errors
    }

    throw error;
  }

  return {
    totalQueries: queries.length,
    successCount,
    errorCount,
    totalExecutionTimeMs: Date.now() - startTime,
    results
  };
}

/**
 * Format batch execution result for display
 */
export function formatBatchResult(result: BatchExecutionResult): string {
  let output = `## Batch Execution Result\n\n`;
  output += `- **Total Queries:** ${result.totalQueries}\n`;
  output += `- **Successful:** ${result.successCount} âœ…\n`;
  output += `- **Failed:** ${result.errorCount} âŒ\n`;
  output += `- **Total Time:** ${result.totalExecutionTimeMs}ms\n\n`;

  output += `### Query Results\n\n`;

  result.results.forEach((r, index) => {
    const status = r.success ? 'âœ…' : 'âŒ';
    output += `**${index + 1}. ${r.id}** ${status}\n`;
    output += `- Execution Time: ${r.executionTimeMs}ms\n`;

    if (r.success) {
      output += `- Rows Affected: ${r.rowsAffected}\n`;
      if (r.data && r.data.length > 0) {
        output += `- Returned: ${r.data.length} rows\n`;
      }
    } else {
      output += `- Error: ${r.error}\n`;
    }
    output += '\n';
  });

  return output;
}

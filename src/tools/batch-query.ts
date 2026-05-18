/**
 * batch_query tool
 * Execute multiple queries in a single request
 */

import { executeQuery as dbExecuteQuery } from '../db/connection.js';
import { validateQuery, formatSqlError } from '../utils/query-validator.js';
import { formatQueryResults } from '../utils/formatters.js';

export const batchQueryDefinition = {
  name: 'batch_query',
  description: 'Execute multiple SELECT queries in a single request. Each query is executed independently and results are returned together. Useful for fetching related data efficiently.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      queries: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: {
              type: 'string',
              description: 'A label for this query (for identification in results)'
            },
            query: {
              type: 'string',
              description: 'The SELECT query to execute'
            }
          },
          required: ['query']
        },
        description: 'Array of queries to execute. Each query can have an optional name.'
      },
      stop_on_error: {
        type: 'boolean',
        description: 'Stop executing remaining queries if one fails. Default: false'
      }
    },
    required: ['queries']
  }
};

interface QueryInput {
  name?: string;
  query: string;
}

interface QueryResult {
  name: string;
  success: boolean;
  rowCount?: number;
  executionTime: number;
  result?: string;
  error?: string;
}

export async function batchQuery(args: {
  queries: QueryInput[];
  stop_on_error?: boolean;
}): Promise<string> {
  try {
    const queries = args.queries;
    const stopOnError = args.stop_on_error ?? false;

    if (!Array.isArray(queries) || queries.length === 0) {
      return 'No queries provided. Please provide an array of queries to execute.';
    }

    if (queries.length > 5) {
      return 'Too many queries. Maximum 5 queries per batch in production-safe mode.';
    }

    const results: QueryResult[] = [];
    const startTime = Date.now();

    for (let i = 0; i < queries.length; i++) {
      const queryInput = queries[i];
      const queryName = queryInput.name || `Query ${i + 1}`;
      const queryStartTime = Date.now();

      try {
        // Validate query
        const validation = validateQuery(queryInput.query, false);

        if (!validation.isValid) {
          results.push({
            name: queryName,
            success: false,
            executionTime: Date.now() - queryStartTime,
            error: `Validation failed: ${validation.error}`
          });

          if (stopOnError) {
            break;
          }
          continue;
        }

        // Execute query
        const queryToRun = validation.modifiedQuery || queryInput.query;
        const result = await dbExecuteQuery(queryToRun);

        const executionTime = Date.now() - queryStartTime;

        if (result.recordset.length === 0) {
          results.push({
            name: queryName,
            success: true,
            rowCount: 0,
            executionTime,
            result: 'No results returned.'
          });
        } else {
          const columns = Object.keys(result.recordset[0]);
          const formattedResult = formatQueryResults(
            columns,
            result.recordset as Record<string, unknown>[],
            result.recordset.length
          );

          results.push({
            name: queryName,
            success: true,
            rowCount: result.recordset.length,
            executionTime,
            result: formattedResult
          });
        }
      } catch (error) {
        results.push({
          name: queryName,
          success: false,
          executionTime: Date.now() - queryStartTime,
          error: formatSqlError(error)
        });

        if (stopOnError) {
          break;
        }
      }
    }

    const totalTime = Date.now() - startTime;
    const successCount = results.filter(r => r.success).length;
    const errorCount = results.filter(r => !r.success).length;

    // Build output
    let output = `## Batch Query Results\n\n`;
    output += `- **Total Queries**: ${results.length}\n`;
    output += `- **Successful**: ${successCount}\n`;
    output += `- **Failed**: ${errorCount}\n`;
    output += `- **Total Time**: ${totalTime}ms\n\n`;

    output += `---\n\n`;

    for (const result of results) {
      output += `### ${result.name}\n`;
      output += `- **Status**: ${result.success ? 'âœ“ Success' : 'âœ— Failed'}\n`;
      output += `- **Execution Time**: ${result.executionTime}ms\n`;

      if (result.rowCount !== undefined) {
        output += `- **Rows**: ${result.rowCount}\n`;
      }

      output += `\n`;

      if (result.success && result.result) {
        output += result.result + '\n\n';
      } else if (result.error) {
        output += `**Error**: ${result.error}\n\n`;
      }

      output += `---\n\n`;
    }

    return output;
  } catch (error) {
    return `Batch query failed: ${error instanceof Error ? error.message : 'Unknown error'}`;
  }
}

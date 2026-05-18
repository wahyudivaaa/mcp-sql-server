/**
 * Connection Health Check Utility
 * Monitors database connection health and provides diagnostics
 */

import sql from 'mssql';
import { getConnection, getCurrentServer } from '../db/connection.js';

export interface HealthCheckResult {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: Date;
  server: string | null;
  database: string | null;
  latencyMs: number;
  poolStats: {
    size: number;
    available: number;
    pending: number;
    borrowed: number;
  } | null;
  checks: {
    connection: boolean;
    queryExecution: boolean;
    poolHealth: boolean;
  };
  errors: string[];
}

/**
 * Perform a comprehensive health check on the database connection
 */
export async function performHealthCheck(): Promise<HealthCheckResult> {
  const startTime = Date.now();
  const errors: string[] = [];
  const checks = {
    connection: false,
    queryExecution: false,
    poolHealth: false
  };

  const { server, database } = getCurrentServer();

  let pool: sql.ConnectionPool | null = null;
  let poolStats = null;

  try {
    // Check 1: Connection availability
    pool = await getConnection();
    checks.connection = pool.connected;

    if (!checks.connection) {
      errors.push('Connection pool is not connected');
    }

    // Check 2: Pool health statistics
    if (pool) {
      poolStats = {
        size: pool.size || 0,
        available: pool.available || 0,
        pending: pool.pending || 0,
        borrowed: pool.size - (pool.available || 0)
      };

      // Pool is healthy if there are available connections or pending is not too high
      checks.poolHealth = poolStats.available > 0 || poolStats.pending < 5;

      if (!checks.poolHealth) {
        errors.push(`Pool exhausted: ${poolStats.pending} pending requests, ${poolStats.available} available`);
      }
    }

    // Check 3: Query execution test
    if (checks.connection) {
      try {
        const testResult = await pool!.request().query('SELECT 1 AS health_check');
        checks.queryExecution = testResult.recordset[0]?.health_check === 1;
      } catch (queryError) {
        checks.queryExecution = false;
        errors.push(`Query execution failed: ${queryError instanceof Error ? queryError.message : 'Unknown error'}`);
      }
    }

  } catch (error) {
    errors.push(`Health check failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }

  const latencyMs = Date.now() - startTime;

  // Determine overall status
  let status: 'healthy' | 'degraded' | 'unhealthy';
  if (checks.connection && checks.queryExecution && checks.poolHealth) {
    status = 'healthy';
  } else if (checks.connection && checks.queryExecution) {
    status = 'degraded';
  } else {
    status = 'unhealthy';
  }

  return {
    status,
    timestamp: new Date(),
    server: server?.alias || null,
    database: database || null,
    latencyMs,
    poolStats,
    checks,
    errors
  };
}

/**
 * Format health check result for display
 */
export function formatHealthCheckResult(result: HealthCheckResult, verbose: boolean = false): string {
  const statusEmoji = {
    healthy: 'âœ…',
    degraded: 'âš ï¸',
    unhealthy: 'âŒ'
  };

  let output = `## Connection Health Check\n\n`;
  output += `**Status:** ${statusEmoji[result.status]} ${result.status.toUpperCase()}\n`;
  output += `**Timestamp:** ${result.timestamp.toISOString()}\n`;
  output += `**Server:** ${result.server || 'Not connected'}\n`;
  output += `**Database:** ${result.database || 'N/A'}\n`;
  output += `**Latency:** ${result.latencyMs}ms\n\n`;

  output += `### Checks\n`;
  output += `- Connection: ${result.checks.connection ? 'âœ… OK' : 'âŒ Failed'}\n`;
  output += `- Query Execution: ${result.checks.queryExecution ? 'âœ… OK' : 'âŒ Failed'}\n`;
  output += `- Pool Health: ${result.checks.poolHealth ? 'âœ… OK' : 'âŒ Failed'}\n\n`;

  if (verbose && result.poolStats) {
    output += `### Pool Statistics\n`;
    output += `- Pool Size: ${result.poolStats.size}\n`;
    output += `- Available: ${result.poolStats.available}\n`;
    output += `- Borrowed: ${result.poolStats.borrowed}\n`;
    output += `- Pending: ${result.poolStats.pending}\n\n`;
  }

  if (result.errors.length > 0) {
    output += `### Errors\n`;
    result.errors.forEach(err => {
      output += `- âŒ ${err}\n`;
    });
  }

  return output;
}

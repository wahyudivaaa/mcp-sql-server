/**
 * Query Timeout Configuration Utility
 * Manages query timeout settings per query or globally
 */

import sql from 'mssql';
import { getConnection } from '../db/connection.js';

export interface TimeoutConfig {
  defaultTimeoutMs: number;
  maxTimeoutMs: number;
  minTimeoutMs: number;
}

export interface QueryWithTimeout {
  query: string;
  timeoutMs?: number;
  params?: Record<string, unknown>;
}

export interface TimeoutResult<T> {
  success: boolean;
  data?: T;
  timedOut: boolean;
  executionTimeMs: number;
  configuredTimeoutMs: number;
  error?: string;
}

// Default configuration
const defaultConfig: TimeoutConfig = {
  defaultTimeoutMs: 15000,  // 15 seconds
  maxTimeoutMs: 60000,      // 1 minute
  minTimeoutMs: 1000        // 1 second
};

let currentConfig: TimeoutConfig = { ...defaultConfig };

/**
 * Get current timeout configuration
 */
export function getTimeoutConfig(): TimeoutConfig {
  return { ...currentConfig };
}

/**
 * Update timeout configuration
 */
export function setTimeoutConfig(config: Partial<TimeoutConfig>): TimeoutConfig {
  currentConfig = {
    ...currentConfig,
    ...config
  };

  // Ensure valid ranges
  if (currentConfig.minTimeoutMs < 100) {
    currentConfig.minTimeoutMs = 100;
  }
  if (currentConfig.maxTimeoutMs > 60000) {
    currentConfig.maxTimeoutMs = 60000; // Max 1 minute
  }
  if (currentConfig.defaultTimeoutMs < currentConfig.minTimeoutMs) {
    currentConfig.defaultTimeoutMs = currentConfig.minTimeoutMs;
  }
  if (currentConfig.defaultTimeoutMs > currentConfig.maxTimeoutMs) {
    currentConfig.defaultTimeoutMs = currentConfig.maxTimeoutMs;
  }

  return { ...currentConfig };
}

/**
 * Reset timeout configuration to defaults
 */
export function resetTimeoutConfig(): TimeoutConfig {
  currentConfig = { ...defaultConfig };
  return { ...currentConfig };
}

/**
 * Validate and normalize timeout value
 */
function normalizeTimeout(timeoutMs?: number): number {
  if (timeoutMs === undefined) {
    return currentConfig.defaultTimeoutMs;
  }

  if (timeoutMs < currentConfig.minTimeoutMs) {
    return currentConfig.minTimeoutMs;
  }

  if (timeoutMs > currentConfig.maxTimeoutMs) {
    return currentConfig.maxTimeoutMs;
  }

  return timeoutMs;
}

/**
 * Execute query with configurable timeout
 */
export async function executeWithTimeout<T = Record<string, unknown>>(
  queryConfig: QueryWithTimeout
): Promise<TimeoutResult<sql.IResult<T>>> {
  const timeoutMs = normalizeTimeout(queryConfig.timeoutMs);
  const startTime = Date.now();

  try {
    const pool = await getConnection();
    const request = pool.request();

    (request as any).timeout = timeoutMs;

    // Add parameters if provided
    if (queryConfig.params) {
      for (const [key, value] of Object.entries(queryConfig.params)) {
        request.input(key, value);
      }
    }

    const cancelTimer = setTimeout(() => {
      try {
        request.cancel();
      } catch {
        // Ignore cancel errors; the driver timeout will surface the failure.
      }
    }, timeoutMs + 250);

    let result: sql.IResult<T>;
    try {
      result = await request.query<T>(queryConfig.query);
    } finally {
      clearTimeout(cancelTimer);
    }

    return {
      success: true,
      data: result,
      timedOut: false,
      executionTimeMs: Date.now() - startTime,
      configuredTimeoutMs: timeoutMs
    };

  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    const timedOut = errorMessage.includes('timed out') ||
                     errorMessage.includes('ETIMEOUT') ||
                     errorMessage.includes('timeout');

    return {
      success: false,
      timedOut,
      executionTimeMs: Date.now() - startTime,
      configuredTimeoutMs: timeoutMs,
      error: errorMessage
    };
  }
}

/**
 * Execute query with automatic timeout adjustment based on query complexity
 */
export async function executeWithAdaptiveTimeout<T = Record<string, unknown>>(
  query: string,
  params?: Record<string, unknown>
): Promise<TimeoutResult<sql.IResult<T>>> {
  // Estimate timeout based on query complexity
  const estimatedTimeout = estimateQueryTimeout(query);

  return executeWithTimeout<T>({
    query,
    timeoutMs: estimatedTimeout,
    params
  });
}

/**
 * Estimate appropriate timeout based on query complexity
 */
function estimateQueryTimeout(query: string): number {
  const normalizedQuery = query.toUpperCase();
  let multiplier = 1;

  // Complex operations get more time
  if (normalizedQuery.includes('JOIN')) {
    multiplier += 0.5 * (normalizedQuery.match(/JOIN/g)?.length || 0);
  }

  if (normalizedQuery.includes('SUBQUERY') || normalizedQuery.includes('SELECT') && normalizedQuery.split('SELECT').length > 2) {
    multiplier += 1;
  }

  if (normalizedQuery.includes('GROUP BY')) {
    multiplier += 0.5;
  }

  if (normalizedQuery.includes('ORDER BY')) {
    multiplier += 0.3;
  }

  if (normalizedQuery.includes('DISTINCT')) {
    multiplier += 0.3;
  }

  if (normalizedQuery.includes('UNION')) {
    multiplier += 0.5 * (normalizedQuery.match(/UNION/g)?.length || 0);
  }

  // Aggregate functions
  const aggregates = ['COUNT', 'SUM', 'AVG', 'MIN', 'MAX'];
  for (const agg of aggregates) {
    if (normalizedQuery.includes(agg)) {
      multiplier += 0.2;
    }
  }

  // Calculate final timeout
  const baseTimeout = currentConfig.defaultTimeoutMs;
  const calculatedTimeout = Math.round(baseTimeout * multiplier);

  return Math.min(calculatedTimeout, currentConfig.maxTimeoutMs);
}

/**
 * Format timeout result for display
 */
export function formatTimeoutResult<T>(result: TimeoutResult<T>): string {
  let output = `## Query Execution Result\n\n`;
  output += `- **Success:** ${result.success ? 'âœ… Yes' : 'âŒ No'}\n`;
  output += `- **Timed Out:** ${result.timedOut ? 'â±ï¸ Yes' : 'No'}\n`;
  output += `- **Execution Time:** ${result.executionTimeMs}ms\n`;
  output += `- **Configured Timeout:** ${result.configuredTimeoutMs}ms\n`;

  if (result.error) {
    output += `- **Error:** ${result.error}\n`;
  }

  if (result.timedOut) {
    output += `\nâš ï¸ **Tip:** Consider optimizing your query or increasing the timeout limit.\n`;
  }

  return output;
}

/**
 * Format timeout configuration for display
 */
export function formatTimeoutConfig(config: TimeoutConfig): string {
  return `## Timeout Configuration\n\n` +
    `- **Default Timeout:** ${config.defaultTimeoutMs}ms (${config.defaultTimeoutMs / 1000}s)\n` +
    `- **Maximum Timeout:** ${config.maxTimeoutMs}ms (${config.maxTimeoutMs / 1000}s)\n` +
    `- **Minimum Timeout:** ${config.minTimeoutMs}ms (${config.minTimeoutMs / 1000}s)\n`;
}

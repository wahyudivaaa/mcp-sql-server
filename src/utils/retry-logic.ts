/**
 * Connection Retry Logic Utility
 * Provides automatic retry mechanism for database connections
 */

import sql from 'mssql';

export interface RetryOptions {
  maxRetries?: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
  backoffMultiplier?: number;
  retryableErrors?: string[];
}

export interface RetryResult<T> {
  success: boolean;
  data?: T;
  attempts: number;
  totalTimeMs: number;
  lastError?: Error;
  retryHistory: RetryAttempt[];
}

export interface RetryAttempt {
  attempt: number;
  timestamp: Date;
  success: boolean;
  errorMessage?: string;
  delayMs: number;
}

const DEFAULT_RETRYABLE_ERRORS = [
  'ETIMEOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'ESOCKET',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ENOTFOUND',
  'ConnectionError',
  'TransientError'
];

/**
 * Execute a function with automatic retry logic
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {}
): Promise<RetryResult<T>> {
  const {
    maxRetries = 3,
    initialDelayMs = 1000,
    maxDelayMs = 30000,
    backoffMultiplier = 2,
    retryableErrors = DEFAULT_RETRYABLE_ERRORS
  } = options;

  const startTime = Date.now();
  const retryHistory: RetryAttempt[] = [];
  let lastError: Error | undefined;
  let currentDelay = initialDelayMs;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    const attemptStart = Date.now();

    try {
      const result = await fn();

      retryHistory.push({
        attempt,
        timestamp: new Date(attemptStart),
        success: true,
        delayMs: attempt > 1 ? currentDelay : 0
      });

      return {
        success: true,
        data: result,
        attempts: attempt,
        totalTimeMs: Date.now() - startTime,
        retryHistory
      };

    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));

      retryHistory.push({
        attempt,
        timestamp: new Date(attemptStart),
        success: false,
        errorMessage: lastError.message,
        delayMs: attempt > 1 ? currentDelay : 0
      });

      // Check if error is retryable
      const isRetryable = isRetryableError(lastError, retryableErrors);

      if (!isRetryable || attempt > maxRetries) {
        return {
          success: false,
          attempts: attempt,
          totalTimeMs: Date.now() - startTime,
          lastError,
          retryHistory
        };
      }

      // Wait before next retry with exponential backoff
      await sleep(currentDelay);
      currentDelay = Math.min(currentDelay * backoffMultiplier, maxDelayMs);
    }
  }

  return {
    success: false,
    attempts: maxRetries + 1,
    totalTimeMs: Date.now() - startTime,
    lastError,
    retryHistory
  };
}

/**
 * Check if an error is retryable
 */
function isRetryableError(error: Error, retryableErrors: string[]): boolean {
  const errorString = error.message + (error.name || '') + ((error as any).code || '');

  return retryableErrors.some(retryable =>
    errorString.toLowerCase().includes(retryable.toLowerCase())
  );
}

/**
 * Sleep for specified milliseconds
 */
function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Connect to SQL Server with retry logic
 */
export async function connectWithRetry(
  config: sql.config,
  options: RetryOptions = {}
): Promise<RetryResult<sql.ConnectionPool>> {
  return withRetry(async () => {
    const pool = await sql.connect(config);
    return pool;
  }, options);
}

/**
 * Execute query with retry logic
 */
export async function executeQueryWithRetry<T>(
  pool: sql.ConnectionPool,
  query: string,
  options: RetryOptions = {}
): Promise<RetryResult<sql.IResult<T>>> {
  return withRetry(async () => {
    return pool.request().query<T>(query);
  }, {
    ...options,
    maxRetries: options.maxRetries ?? 2 // Default fewer retries for queries
  });
}

/**
 * Format retry result for display
 */
export function formatRetryResult<T>(result: RetryResult<T>): string {
  let output = `## Retry Result\n\n`;
  output += `- **Success:** ${result.success ? 'âœ… Yes' : 'âŒ No'}\n`;
  output += `- **Attempts:** ${result.attempts}\n`;
  output += `- **Total Time:** ${result.totalTimeMs}ms\n`;

  if (result.lastError) {
    output += `- **Last Error:** ${result.lastError.message}\n`;
  }

  output += `\n### Retry History\n`;
  result.retryHistory.forEach(attempt => {
    const status = attempt.success ? 'âœ…' : 'âŒ';
    output += `${attempt.attempt}. ${status} ${attempt.timestamp.toISOString()}`;
    if (attempt.delayMs > 0) {
      output += ` (after ${attempt.delayMs}ms delay)`;
    }
    if (attempt.errorMessage) {
      output += `\n   Error: ${attempt.errorMessage}`;
    }
    output += '\n';
  });

  return output;
}

/**
 * Circuit Breaker implementation for connection management
 */
export class CircuitBreaker {
  private failures: number = 0;
  private lastFailure: Date | null = null;
  private state: 'closed' | 'open' | 'half-open' = 'closed';

  constructor(
    private threshold: number = 5,
    private resetTimeMs: number = 60000
  ) {}

  /**
   * Check if circuit allows requests
   */
  canExecute(): boolean {
    if (this.state === 'closed') {
      return true;
    }

    if (this.state === 'open') {
      // Check if reset time has passed
      if (this.lastFailure && Date.now() - this.lastFailure.getTime() > this.resetTimeMs) {
        this.state = 'half-open';
        return true;
      }
      return false;
    }

    // half-open: allow one request to test
    return true;
  }

  /**
   * Record a successful execution
   */
  recordSuccess(): void {
    this.failures = 0;
    this.state = 'closed';
  }

  /**
   * Record a failed execution
   */
  recordFailure(): void {
    this.failures++;
    this.lastFailure = new Date();

    if (this.failures >= this.threshold) {
      this.state = 'open';
    }
  }

  /**
   * Get current circuit state
   */
  getState(): { state: string; failures: number; lastFailure: Date | null } {
    return {
      state: this.state,
      failures: this.failures,
      lastFailure: this.lastFailure
    };
  }

  /**
   * Reset the circuit breaker
   */
  reset(): void {
    this.failures = 0;
    this.lastFailure = null;
    this.state = 'closed';
  }
}

// Global circuit breaker instance
export const connectionCircuitBreaker = new CircuitBreaker();

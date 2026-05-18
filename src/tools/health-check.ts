/**
 * health_check tool
 * Performs database connection health monitoring
 */

import { performHealthCheck, formatHealthCheckResult } from '../utils/health-check.js';

export const healthCheckDefinition = {
  name: 'health_check',
  description: 'Perform a comprehensive health check on the database connection. Returns connection status, pool health, query execution capability, and response time metrics.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      verbose: {
        type: 'boolean',
        description: 'Include detailed pool statistics in the response. Default: false'
      }
    },
    required: []
  }
};

export async function healthCheck(args: {
  verbose?: boolean;
}): Promise<string> {
  try {
    const result = await performHealthCheck();
    return formatHealthCheckResult(result, args.verbose ?? false);
  } catch (error) {
    return `Health check failed: ${error instanceof Error ? error.message : 'Unknown error'}`;
  }
}

/**
 * query_history tool
 * View and manage query execution history
 */

import { queryHistory, formatQueryHistory } from '../utils/query-history.js';

export const queryHistoryDefinition = {
  name: 'query_history',
  description: 'View query execution history. Shows recent queries with execution time, status, and row counts. Useful for auditing and debugging.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      action: {
        type: 'string',
        enum: ['list', 'clear', 'stats', 'export'],
        description: 'Action to perform: list (show history), clear (remove all), stats (show statistics), export (JSON export). Default: list'
      },
      limit: {
        type: 'number',
        description: 'Maximum number of entries to show (for list action). Default: 20'
      },
      status_filter: {
        type: 'string',
        enum: ['success', 'error', 'all'],
        description: 'Filter by execution status. Default: all'
      },
      server_filter: {
        type: 'string',
        description: 'Filter by server name'
      },
      database_filter: {
        type: 'string',
        description: 'Filter by database name'
      }
    },
    required: []
  }
};

export async function queryHistoryTool(args: {
  action?: string;
  limit?: number;
  status_filter?: string;
  server_filter?: string;
  database_filter?: string;
}): Promise<string> {
  try {
    const action = args.action?.toLowerCase() || 'list';
    const limit = Math.min(100, Math.max(1, args.limit ?? 20));

    switch (action) {
      case 'list': {
        const entries = queryHistory.getHistory({
          limit,
          status: args.status_filter === 'all' ? undefined : args.status_filter as 'success' | 'error',
          server: args.server_filter,
          database: args.database_filter
        });

        if (entries.length === 0) {
          return 'No query history found matching the specified filters.';
        }

        return formatQueryHistory(entries);
      }

      case 'clear': {
        queryHistory.clearHistory();
        return 'Query history has been cleared.';
      }

      case 'stats': {
        const stats = queryHistory.getStatistics();

        let output = '## Query History Statistics\n\n';
        output += `| Metric | Value |\n`;
        output += `|--------|-------|\n`;
        output += `| Total Queries | ${stats.totalQueries} |\n`;
        output += `| Successful | ${stats.successCount} |\n`;
        output += `| Failed | ${stats.errorCount} |\n`;
        output += `| Success Rate | ${stats.totalQueries > 0 ? ((stats.successCount / stats.totalQueries) * 100).toFixed(1) : 0}% |\n`;
        output += `| Avg Execution Time | ${stats.averageExecutionTimeMs}ms |\n`;
        output += `| Total Rows Returned | ${stats.totalRowsAffected} |\n`;

        const serverEntries = Object.entries(stats.queriesByServer);
        if (serverEntries.length > 0) {
          output += `\n### Queries by Server\n`;
          output += `| Server | Count |\n`;
          output += `|--------|-------|\n`;
          for (const [server, count] of serverEntries) {
            output += `| ${server} | ${count} |\n`;
          }
        }

        const dbEntries = Object.entries(stats.queriesByDatabase);
        if (dbEntries.length > 0) {
          output += `\n### Queries by Database\n`;
          output += `| Database | Count |\n`;
          output += `|----------|-------|\n`;
          for (const [db, count] of dbEntries) {
            output += `| ${db} | ${count} |\n`;
          }
        }

        return output;
      }

      case 'export': {
        const entries = queryHistory.getHistory({ limit: 1000 });
        return '```json\n' + JSON.stringify(entries, null, 2) + '\n```';
      }

      default:
        return `Unknown action: ${action}. Valid actions: list, clear, stats, export`;
    }
  } catch (error) {
    return `Query history operation failed: ${error instanceof Error ? error.message : 'Unknown error'}`;
  }
}

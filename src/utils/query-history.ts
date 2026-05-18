/**
 * Query History / Audit Log Utility
 * Records and manages query execution history
 */

export interface QueryHistoryEntry {
  id: string;
  timestamp: Date;
  query: string;
  server: string;
  database: string;
  executionTimeMs: number;
  rowsAffected: number;
  status: 'success' | 'error';
  errorMessage?: string;
  user?: string;
}

export interface QueryHistoryOptions {
  maxEntries?: number;
  persistToDisk?: boolean;
}

class QueryHistoryManager {
  private history: QueryHistoryEntry[] = [];
  private maxEntries: number;
  private idCounter: number = 0;

  constructor(options: QueryHistoryOptions = {}) {
    this.maxEntries = options.maxEntries || 1000;
  }

  /**
   * Generate unique ID for history entry
   */
  private generateId(): string {
    this.idCounter++;
    return `qh_${Date.now()}_${this.idCounter}`;
  }

  /**
   * Add a new query to history
   */
  addEntry(entry: Omit<QueryHistoryEntry, 'id' | 'timestamp'>): QueryHistoryEntry {
    const newEntry: QueryHistoryEntry = {
      id: this.generateId(),
      timestamp: new Date(),
      ...entry
    };

    this.history.unshift(newEntry);

    // Trim history if exceeds max entries
    if (this.history.length > this.maxEntries) {
      this.history = this.history.slice(0, this.maxEntries);
    }

    return newEntry;
  }

  /**
   * Get all history entries
   */
  getHistory(options?: {
    limit?: number;
    offset?: number;
    server?: string;
    database?: string;
    status?: 'success' | 'error';
    startDate?: Date;
    endDate?: Date;
  }): QueryHistoryEntry[] {
    let filtered = [...this.history];

    if (options?.server) {
      filtered = filtered.filter(e => e.server.toLowerCase() === options.server!.toLowerCase());
    }

    if (options?.database) {
      filtered = filtered.filter(e => e.database.toLowerCase() === options.database!.toLowerCase());
    }

    if (options?.status) {
      filtered = filtered.filter(e => e.status === options.status);
    }

    if (options?.startDate) {
      filtered = filtered.filter(e => e.timestamp >= options.startDate!);
    }

    if (options?.endDate) {
      filtered = filtered.filter(e => e.timestamp <= options.endDate!);
    }

    const offset = options?.offset || 0;
    const limit = options?.limit || 50;

    return filtered.slice(offset, offset + limit);
  }

  /**
   * Get a single entry by ID
   */
  getEntry(id: string): QueryHistoryEntry | undefined {
    return this.history.find(e => e.id === id);
  }

  /**
   * Get statistics about query history
   */
  getStatistics(): {
    totalQueries: number;
    successCount: number;
    errorCount: number;
    averageExecutionTimeMs: number;
    totalRowsAffected: number;
    queriesByServer: Record<string, number>;
    queriesByDatabase: Record<string, number>;
  } {
    const successEntries = this.history.filter(e => e.status === 'success');
    const errorEntries = this.history.filter(e => e.status === 'error');

    const totalExecutionTime = successEntries.reduce((sum, e) => sum + e.executionTimeMs, 0);
    const totalRows = successEntries.reduce((sum, e) => sum + e.rowsAffected, 0);

    const queriesByServer: Record<string, number> = {};
    const queriesByDatabase: Record<string, number> = {};

    this.history.forEach(e => {
      queriesByServer[e.server] = (queriesByServer[e.server] || 0) + 1;
      queriesByDatabase[e.database] = (queriesByDatabase[e.database] || 0) + 1;
    });

    return {
      totalQueries: this.history.length,
      successCount: successEntries.length,
      errorCount: errorEntries.length,
      averageExecutionTimeMs: successEntries.length > 0 ? Math.round(totalExecutionTime / successEntries.length) : 0,
      totalRowsAffected: totalRows,
      queriesByServer,
      queriesByDatabase
    };
  }

  /**
   * Clear all history
   */
  clearHistory(): void {
    this.history = [];
    this.idCounter = 0;
  }

  /**
   * Clear history older than specified date
   */
  clearOlderThan(date: Date): number {
    const originalLength = this.history.length;
    this.history = this.history.filter(e => e.timestamp >= date);
    return originalLength - this.history.length;
  }

  /**
   * Get recent slow queries
   */
  getSlowQueries(thresholdMs: number = 1000, limit: number = 10): QueryHistoryEntry[] {
    return this.history
      .filter(e => e.status === 'success' && e.executionTimeMs >= thresholdMs)
      .sort((a, b) => b.executionTimeMs - a.executionTimeMs)
      .slice(0, limit);
  }

  /**
   * Get recent failed queries
   */
  getFailedQueries(limit: number = 10): QueryHistoryEntry[] {
    return this.history
      .filter(e => e.status === 'error')
      .slice(0, limit);
  }

  /**
   * Export history to JSON
   */
  exportToJson(): string {
    return JSON.stringify(this.history, null, 2);
  }

  /**
   * Import history from JSON
   */
  importFromJson(json: string): number {
    try {
      const entries = JSON.parse(json) as QueryHistoryEntry[];
      entries.forEach(entry => {
        entry.timestamp = new Date(entry.timestamp);
        this.history.push(entry);
      });
      // Sort by timestamp descending
      this.history.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
      // Trim if needed
      if (this.history.length > this.maxEntries) {
        this.history = this.history.slice(0, this.maxEntries);
      }
      return entries.length;
    } catch {
      throw new Error('Invalid JSON format for query history');
    }
  }
}

// Singleton instance
export const queryHistory = new QueryHistoryManager();

/**
 * Format query history for display
 */
export function formatQueryHistory(entries: QueryHistoryEntry[]): string {
  if (entries.length === 0) {
    return 'No query history found.';
  }

  let output = `## Query History (${entries.length} entries)\n\n`;

  entries.forEach((entry, index) => {
    const statusIcon = entry.status === 'success' ? 'âœ…' : 'âŒ';
    const truncatedQuery = entry.query.length > 100
      ? entry.query.substring(0, 100) + '...'
      : entry.query;

    output += `### ${index + 1}. ${statusIcon} ${entry.timestamp.toISOString()}\n`;
    output += `- **Server:** ${entry.server} â†’ ${entry.database}\n`;
    output += `- **Execution Time:** ${entry.executionTimeMs}ms\n`;
    output += `- **Rows Affected:** ${entry.rowsAffected}\n`;
    output += `- **Query:** \`${truncatedQuery}\`\n`;
    if (entry.errorMessage) {
      output += `- **Error:** ${entry.errorMessage}\n`;
    }
    output += '\n';
  });

  return output;
}

/**
 * Format query statistics for display
 */
export function formatQueryStatistics(stats: ReturnType<QueryHistoryManager['getStatistics']>): string {
  let output = `## Query Statistics\n\n`;
  output += `- **Total Queries:** ${stats.totalQueries}\n`;
  output += `- **Successful:** ${stats.successCount} (${stats.totalQueries > 0 ? Math.round(stats.successCount / stats.totalQueries * 100) : 0}%)\n`;
  output += `- **Failed:** ${stats.errorCount} (${stats.totalQueries > 0 ? Math.round(stats.errorCount / stats.totalQueries * 100) : 0}%)\n`;
  output += `- **Avg Execution Time:** ${stats.averageExecutionTimeMs}ms\n`;
  output += `- **Total Rows Affected:** ${stats.totalRowsAffected}\n\n`;

  if (Object.keys(stats.queriesByServer).length > 0) {
    output += `### Queries by Server\n`;
    Object.entries(stats.queriesByServer).forEach(([server, count]) => {
      output += `- ${server}: ${count}\n`;
    });
    output += '\n';
  }

  if (Object.keys(stats.queriesByDatabase).length > 0) {
    output += `### Queries by Database\n`;
    Object.entries(stats.queriesByDatabase).forEach(([db, count]) => {
      output += `- ${db}: ${count}\n`;
    });
  }

  return output;
}

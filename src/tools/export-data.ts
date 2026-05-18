/**
 * export_data tool
 * Exports query results to various formats (CSV, JSON, Markdown, HTML, Excel)
 */

import { executeQuery as dbExecuteQuery } from '../db/connection.js';
import { validateQuery, formatSqlError } from '../utils/query-validator.js';
import { exportData, ExportFormat } from '../utils/data-export.js';

export const exportDataDefinition = {
  name: 'export_data',
  description: 'Execute a SELECT query and export results to various formats. Supports CSV, JSON, Markdown, HTML, and Excel XML formats.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      query: {
        type: 'string',
        description: 'The SELECT query to execute'
      },
      format: {
        type: 'string',
        enum: ['csv', 'json', 'markdown', 'html', 'excel'],
        description: 'Export format: csv, json, markdown, html, or excel (XML format). Default: csv'
      },
      include_headers: {
        type: 'boolean',
        description: 'Include column headers in output (for CSV/Markdown). Default: true'
      }
    },
    required: ['query']
  }
};

export async function exportDataTool(args: {
  query: string;
  format?: string;
  include_headers?: boolean;
}): Promise<string> {
  try {
    // Validate query for safety
    const validation = validateQuery(args.query, false);

    if (!validation.isValid) {
      return `Query rejected: ${validation.error}`;
    }

    // Execute the query
    const queryToRun = validation.modifiedQuery || args.query;
    const result = await dbExecuteQuery(queryToRun);

    if (result.recordset.length === 0) {
      return 'Query executed successfully but returned no results to export.';
    }

    // Get column names
    const columns = Object.keys(result.recordset[0]);

    // Determine format
    const format = (args.format?.toLowerCase() || 'csv') as ExportFormat;
    const validFormats: ExportFormat[] = ['csv', 'json', 'markdown', 'html', 'excel'];

    if (!validFormats.includes(format)) {
      return `Invalid format: ${args.format}. Valid formats: ${validFormats.join(', ')}`;
    }

    // Export data
    const exportResult = exportData(
      result.recordset as Record<string, unknown>[],
      {
        format,
        includeHeaders: args.include_headers ?? true
      }
    );

    // Add metadata header
    const header = `## Export Result\n- **Format**: ${format.toUpperCase()}\n- **Rows**: ${result.recordset.length}\n- **Columns**: ${columns.length}\n\n`;

    return header + '```\n' + exportResult + '\n```';
  } catch (error) {
    return `Export failed: ${formatSqlError(error)}`;
  }
}

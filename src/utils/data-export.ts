/**
 * Data Export Utility
 * Exports query results to various formats (CSV, JSON, Excel)
 */

import { executeQuery as dbExecuteQuery } from '../db/connection.js';

export type ExportFormat = 'csv' | 'json' | 'excel' | 'markdown' | 'html';

export interface ExportOptions {
  format: ExportFormat;
  filename?: string;
  includeHeaders?: boolean;
  delimiter?: string;
  dateFormat?: string;
  nullValue?: string;
  maxRows?: number;
}

export interface ExportResult {
  success: boolean;
  format: ExportFormat;
  content: string | Buffer;
  filename: string;
  rowCount: number;
  sizeBytes: number;
  executionTimeMs: number;
  error?: string;
}

/**
 * Default export options
 */
const DEFAULT_OPTIONS: Partial<ExportOptions> = {
  includeHeaders: true,
  delimiter: ',',
  dateFormat: 'ISO',
  nullValue: '',
  maxRows: 100000
};

/**
 * Format value for export
 */
function formatValue(value: unknown, options: ExportOptions): string {
  if (value === null || value === undefined) {
    return options.nullValue || '';
  }

  if (value instanceof Date) {
    if (options.dateFormat === 'ISO') {
      return value.toISOString();
    }
    return value.toLocaleString();
  }

  if (typeof value === 'object') {
    return JSON.stringify(value);
  }

  return String(value);
}

/**
 * Escape CSV value
 */
function escapeCsvValue(value: string, delimiter: string): string {
  // If value contains delimiter, quotes, or newlines, wrap in quotes
  if (value.includes(delimiter) || value.includes('"') || value.includes('\n') || value.includes('\r')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Export data to CSV format
 */
function exportToCsv(
  data: Record<string, unknown>[],
  options: ExportOptions
): string {
  if (data.length === 0) {
    return '';
  }

  const delimiter = options.delimiter || ',';
  const columns = Object.keys(data[0]);
  const lines: string[] = [];

  // Add header row
  if (options.includeHeaders) {
    lines.push(columns.map(col => escapeCsvValue(col, delimiter)).join(delimiter));
  }

  // Add data rows
  for (const row of data) {
    const values = columns.map(col => {
      const formatted = formatValue(row[col], options);
      return escapeCsvValue(formatted, delimiter);
    });
    lines.push(values.join(delimiter));
  }

  return lines.join('\n');
}

/**
 * Export data to JSON format
 */
function exportToJson(
  data: Record<string, unknown>[],
  options: ExportOptions
): string {
  // Process dates and special values
  const processed = data.map(row => {
    const newRow: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      if (value instanceof Date) {
        newRow[key] = options.dateFormat === 'ISO' ? value.toISOString() : value.toLocaleString();
      } else if (value === null || value === undefined) {
        newRow[key] = null;
      } else {
        newRow[key] = value;
      }
    }
    return newRow;
  });

  return JSON.stringify(processed, null, 2);
}

/**
 * Export data to Markdown table format
 */
function exportToMarkdown(
  data: Record<string, unknown>[],
  options: ExportOptions
): string {
  if (data.length === 0) {
    return '*No data*';
  }

  const columns = Object.keys(data[0]);
  const lines: string[] = [];

  // Header
  lines.push('| ' + columns.join(' | ') + ' |');
  lines.push('| ' + columns.map(() => '---').join(' | ') + ' |');

  // Data rows
  for (const row of data) {
    const values = columns.map(col => {
      const formatted = formatValue(row[col], options);
      // Escape pipe characters in markdown
      return formatted.replace(/\|/g, '\\|').substring(0, 100);
    });
    lines.push('| ' + values.join(' | ') + ' |');
  }

  return lines.join('\n');
}

/**
 * Export data to HTML table format
 */
function exportToHtml(
  data: Record<string, unknown>[],
  options: ExportOptions
): string {
  if (data.length === 0) {
    return '<p>No data</p>';
  }

  const columns = Object.keys(data[0]);
  const escapeHtml = (str: string): string => {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  };

  let html = '<table border="1" cellpadding="5" cellspacing="0">\n';

  // Header
  if (options.includeHeaders) {
    html += '  <thead>\n    <tr>\n';
    for (const col of columns) {
      html += `      <th>${escapeHtml(col)}</th>\n`;
    }
    html += '    </tr>\n  </thead>\n';
  }

  // Body
  html += '  <tbody>\n';
  for (const row of data) {
    html += '    <tr>\n';
    for (const col of columns) {
      const formatted = formatValue(row[col], options);
      html += `      <td>${escapeHtml(formatted)}</td>\n`;
    }
    html += '    </tr>\n';
  }
  html += '  </tbody>\n</table>';

  return html;
}

/**
 * Export data to Excel XML format (can be opened in Excel)
 */
function exportToExcelXml(
  data: Record<string, unknown>[],
  options: ExportOptions
): string {
  if (data.length === 0) {
    return '';
  }

  const columns = Object.keys(data[0]);
  const escapeXml = (str: string): string => {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  };

  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<?mso-application progid="Excel.Sheet"?>\n';
  xml += '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"\n';
  xml += '  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">\n';
  xml += '  <Worksheet ss:Name="Sheet1">\n';
  xml += '    <Table>\n';

  // Header row
  if (options.includeHeaders) {
    xml += '      <Row>\n';
    for (const col of columns) {
      xml += `        <Cell><Data ss:Type="String">${escapeXml(col)}</Data></Cell>\n`;
    }
    xml += '      </Row>\n';
  }

  // Data rows
  for (const row of data) {
    xml += '      <Row>\n';
    for (const col of columns) {
      const value = row[col];
      let type = 'String';
      let formatted = formatValue(value, options);

      if (typeof value === 'number') {
        type = 'Number';
      } else if (value instanceof Date) {
        type = 'DateTime';
        formatted = value.toISOString();
      }

      xml += `        <Cell><Data ss:Type="${type}">${escapeXml(formatted)}</Data></Cell>\n`;
    }
    xml += '      </Row>\n';
  }

  xml += '    </Table>\n';
  xml += '  </Worksheet>\n';
  xml += '</Workbook>';

  return xml;
}

/**
 * Export query results to specified format
 */
export async function exportQueryResults(
  query: string,
  options: Partial<ExportOptions>
): Promise<ExportResult> {
  const startTime = Date.now();
  const mergedOptions: ExportOptions = {
    ...DEFAULT_OPTIONS,
    ...options,
    format: options.format || 'csv'
  };

  try {
    // Execute query
    const result = await dbExecuteQuery(query);
    let data = result.recordset as Record<string, unknown>[];

    // Apply max rows limit
    if (mergedOptions.maxRows && data.length > mergedOptions.maxRows) {
      data = data.slice(0, mergedOptions.maxRows);
    }

    // Export based on format
    let content: string;
    let extension: string;

    switch (mergedOptions.format) {
      case 'csv':
        content = exportToCsv(data, mergedOptions);
        extension = 'csv';
        break;
      case 'json':
        content = exportToJson(data, mergedOptions);
        extension = 'json';
        break;
      case 'markdown':
        content = exportToMarkdown(data, mergedOptions);
        extension = 'md';
        break;
      case 'html':
        content = exportToHtml(data, mergedOptions);
        extension = 'html';
        break;
      case 'excel':
        content = exportToExcelXml(data, mergedOptions);
        extension = 'xml';
        break;
      default:
        throw new Error(`Unsupported export format: ${mergedOptions.format}`);
    }

    const filename = mergedOptions.filename || `export_${Date.now()}.${extension}`;

    return {
      success: true,
      format: mergedOptions.format,
      content,
      filename,
      rowCount: data.length,
      sizeBytes: Buffer.byteLength(content, 'utf8'),
      executionTimeMs: Date.now() - startTime
    };

  } catch (error) {
    return {
      success: false,
      format: mergedOptions.format,
      content: '',
      filename: '',
      rowCount: 0,
      sizeBytes: 0,
      executionTimeMs: Date.now() - startTime,
      error: error instanceof Error ? error.message : String(error)
    };
  }
}

/**
 * Export data directly (without executing query)
 */
export function exportData(
  data: Record<string, unknown>[],
  options: Partial<ExportOptions>
): ExportResult {
  const startTime = Date.now();
  const mergedOptions: ExportOptions = {
    ...DEFAULT_OPTIONS,
    ...options,
    format: options.format || 'csv'
  };

  try {
    // Apply max rows limit
    let exportData = data;
    if (mergedOptions.maxRows && data.length > mergedOptions.maxRows) {
      exportData = data.slice(0, mergedOptions.maxRows);
    }

    let content: string;
    let extension: string;

    switch (mergedOptions.format) {
      case 'csv':
        content = exportToCsv(exportData, mergedOptions);
        extension = 'csv';
        break;
      case 'json':
        content = exportToJson(exportData, mergedOptions);
        extension = 'json';
        break;
      case 'markdown':
        content = exportToMarkdown(exportData, mergedOptions);
        extension = 'md';
        break;
      case 'html':
        content = exportToHtml(exportData, mergedOptions);
        extension = 'html';
        break;
      case 'excel':
        content = exportToExcelXml(exportData, mergedOptions);
        extension = 'xml';
        break;
      default:
        throw new Error(`Unsupported export format: ${mergedOptions.format}`);
    }

    const filename = mergedOptions.filename || `export_${Date.now()}.${extension}`;

    return {
      success: true,
      format: mergedOptions.format,
      content,
      filename,
      rowCount: exportData.length,
      sizeBytes: Buffer.byteLength(content, 'utf8'),
      executionTimeMs: Date.now() - startTime
    };

  } catch (error) {
    return {
      success: false,
      format: mergedOptions.format,
      content: '',
      filename: '',
      rowCount: 0,
      sizeBytes: 0,
      executionTimeMs: Date.now() - startTime,
      error: error instanceof Error ? error.message : String(error)
    };
  }
}

/**
 * Format export result for display
 */
export function formatExportResult(result: ExportResult): string {
  if (!result.success) {
    return `## Export Failed\n\nâŒ Error: ${result.error}`;
  }

  const formatBytes = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  };

  let output = `## Export Successful\n\n`;
  output += `- **Format:** ${result.format.toUpperCase()}\n`;
  output += `- **Filename:** ${result.filename}\n`;
  output += `- **Rows Exported:** ${result.rowCount}\n`;
  output += `- **File Size:** ${formatBytes(result.sizeBytes)}\n`;
  output += `- **Execution Time:** ${result.executionTimeMs}ms\n`;

  return output;
}

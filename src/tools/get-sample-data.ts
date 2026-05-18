/**
 * get_sample_data tool
 * Gets a small bounded sample from a table to understand data format.
 */

import { executeQuery } from '../db/connection.js';
import { formatSqlError } from '../utils/query-validator.js';
import { clampInt, parseColumnList, parseSchemaObjectName, quoteTwoPartIdentifier } from '../utils/sql-safety.js';

export const getSampleDataDefinition = {
  name: 'get_sample_data',
  description: 'Get a small bounded TOP sample from a table to understand columns and values. Does not use ORDER BY NEWID() on production tables.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      table_name: {
        type: 'string',
        description: 'Name of the table to sample. Use table or schema.table format.'
      },
      columns: {
        type: 'string',
        description: 'Comma-separated simple column names to include. Default: all columns (*)'
      },
      row_count: {
        type: 'number',
        description: 'Number of sample rows to return (1-20). Default: 5'
      }
    },
    required: ['table_name']
  }
};

export async function getSampleData(args: {
  table_name: string;
  columns?: string;
  row_count?: number;
}): Promise<string> {
  try {
    const table = parseSchemaObjectName(args.table_name);
    const rowCount = clampInt(args.row_count, 1, 20, 5);
    const columns = parseColumnList(args.columns);

    const query = `
      SELECT TOP ${rowCount} ${columns}
      FROM ${quoteTwoPartIdentifier(table)}
    `;

    const result = await executeQuery(query);

    if (result.recordset.length === 0) {
      return `Table '${args.table_name}' is empty or does not exist.`;
    }

    const lines: string[] = [];
    lines.push(`Sample data from ${table.schema}.${table.name} (${result.recordset.length} rows):`);
    lines.push('='.repeat(60));
    lines.push('');

    const colNames = Object.keys(result.recordset[0]);

    for (let i = 0; i < result.recordset.length; i++) {
      lines.push(`--- Row ${i + 1} ---`);
      const row = result.recordset[i] as Record<string, unknown>;
      for (const col of colNames) {
        let value = row[col];
        if (value === null) {
          value = 'NULL';
        } else if (value instanceof Date) {
          value = value.toISOString();
        } else if (typeof value === 'object') {
          value = JSON.stringify(value);
        }

        const strValue = String(value);
        const displayValue = strValue.length > 100 ? `${strValue.substring(0, 100)}...` : strValue;
        lines.push(`  ${col}: ${displayValue}`);
      }
      lines.push('');
    }

    return lines.join('\n');
  } catch (error) {
    return `Error getting sample data: ${formatSqlError(error)}`;
  }
}

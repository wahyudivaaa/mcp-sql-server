/**
 * get_indexes tool
 * Lists indexes on a table for query optimization insights
 */

import { executeQuery } from '../db/connection.js';
import { formatSqlError } from '../utils/query-validator.js';
import { formatTwoPartName, parseSchemaObjectName, quoteLiteral } from '../utils/sql-safety.js';

interface IndexRow {
  index_name: string;
  index_type: string;
  is_unique: boolean;
  is_primary_key: boolean;
  column_name: string;
  column_order: number;
  is_included: boolean;
}

export const getIndexesDefinition = {
  name: 'get_indexes',
  description: 'Get all indexes on a table including column details. Useful for understanding query performance and suggesting optimizations.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      table_name: {
        type: 'string',
        description: 'Name of the table to get indexes for. Can include schema prefix.'
      }
    },
    required: ['table_name']
  }
};

export async function getIndexes(args: {
  table_name: string;
}): Promise<string> {
  try {
    const table = parseSchemaObjectName(args.table_name);
    const fullName = formatTwoPartName(table);

    const query = `
      SELECT
        i.name as index_name,
        i.type_desc as index_type,
        i.is_unique,
        i.is_primary_key,
        c.name as column_name,
        ic.key_ordinal as column_order,
        ic.is_included_column as is_included
      FROM sys.indexes i
      INNER JOIN sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id
      INNER JOIN sys.columns c ON ic.object_id = c.object_id AND ic.column_id = c.column_id
      WHERE i.object_id = OBJECT_ID(${quoteLiteral(fullName)})
        AND i.name IS NOT NULL
      ORDER BY i.name, ic.key_ordinal
    `;

    const result = await executeQuery<IndexRow>(query);

    if (result.recordset.length === 0) {
      return `No indexes found on table '${args.table_name}'. This might affect query performance.`;
    }

    // Group by index name
    const indexMap = new Map<string, { info: IndexRow; columns: string[]; included: string[] }>();

    for (const row of result.recordset) {
      let entry = indexMap.get(row.index_name);
      if (!entry) {
        entry = { info: row, columns: [], included: [] };
        indexMap.set(row.index_name, entry);
      }
      if (row.is_included) {
        entry.included.push(row.column_name);
      } else {
        entry.columns.push(row.column_name);
      }
    }

    const lines: string[] = [];
    lines.push(`Indexes on ${fullName} (${indexMap.size} found):`);
    lines.push('â•'.repeat(60));

    for (const [name, data] of indexMap) {
      lines.push('');
      const flags: string[] = [];
      if (data.info.is_primary_key) flags.push('PRIMARY KEY');
      if (data.info.is_unique && !data.info.is_primary_key) flags.push('UNIQUE');
      flags.push(data.info.index_type);

      lines.push(`[${name}] ${flags.join(', ')}`);
      lines.push(`  Columns: ${data.columns.join(', ')}`);
      if (data.included.length > 0) {
        lines.push(`  Included: ${data.included.join(', ')}`);
      }
    }

    return lines.join('\n');
  } catch (error) {
    return `Error getting indexes: ${formatSqlError(error)}`;
  }
}

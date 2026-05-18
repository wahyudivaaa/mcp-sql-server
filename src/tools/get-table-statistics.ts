/**
 * get_table_statistics tool
 * Gets table size, row count, and index statistics
 */

import { executeQuery } from '../db/connection.js';
import { formatSqlError } from '../utils/query-validator.js';
import { parseSchemaObjectName, quoteLiteral } from '../utils/sql-safety.js';

interface TableStatsRow {
  schema_name: string;
  table_name: string;
  row_count: number;
  total_space_mb: number;
  data_space_mb: number;
  index_space_mb: number;
  unused_space_mb: number;
}

export const getTableStatisticsDefinition = {
  name: 'get_table_statistics',
  description: 'Get table size, row counts, and space usage statistics. Useful for understanding database growth and identifying large tables.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      table_name: {
        type: 'string',
        description: 'Optional: Specific table to get stats for. If not specified, shows top 20 largest tables.'
      },
      order_by: {
        type: 'string',
        enum: ['size', 'rows', 'name'],
        description: 'How to sort results. Default: size'
      }
    },
    required: []
  }
};

export async function getTableStatistics(args: {
  table_name?: string;
  order_by?: 'size' | 'rows' | 'name';
}): Promise<string> {
  try {
    let whereClause = '';

    if (args.table_name) {
      const table = parseSchemaObjectName(args.table_name);
      whereClause = `WHERE s.name = ${quoteLiteral(table.schema)} AND t.name = ${quoteLiteral(table.name)}`;
    }

    const orderBy = args.order_by === 'rows'
      ? 'p.rows DESC'
      : args.order_by === 'name'
        ? 's.name, t.name'
        : 'total_space_mb DESC';

    const query = `
      SELECT TOP 20
        s.name as schema_name,
        t.name as table_name,
        p.rows as row_count,
        CAST(ROUND(((SUM(a.total_pages) * 8) / 1024.00), 2) AS DECIMAL(18,2)) AS total_space_mb,
        CAST(ROUND(((SUM(a.used_pages) * 8) / 1024.00), 2) AS DECIMAL(18,2)) AS data_space_mb,
        CAST(ROUND((((SUM(a.total_pages) - SUM(a.used_pages)) * 8) / 1024.00), 2) AS DECIMAL(18,2)) AS unused_space_mb,
        CAST(ROUND(((SUM(CASE WHEN i.type <= 1 THEN 0 ELSE a.used_pages END) * 8) / 1024.00), 2) AS DECIMAL(18,2)) AS index_space_mb
      FROM sys.tables t
      INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
      INNER JOIN sys.indexes i ON t.object_id = i.object_id
      INNER JOIN sys.partitions p ON i.object_id = p.object_id AND i.index_id = p.index_id
      INNER JOIN sys.allocation_units a ON p.partition_id = a.container_id
      ${whereClause}
      GROUP BY s.name, t.name, p.rows
      ORDER BY ${orderBy}
    `;

    const result = await executeQuery<TableStatsRow>(query);

    if (result.recordset.length === 0) {
      return args.table_name
        ? `Table '${args.table_name}' not found.`
        : 'No tables found in this database.';
    }

    const lines: string[] = [];
    const title = args.table_name
      ? `Statistics for ${args.table_name}`
      : 'Top 20 Largest Tables';
    lines.push(title);
    lines.push('â•'.repeat(60));
    lines.push('');

    // Calculate totals
    let totalRows = 0;
    let totalSize = 0;

    for (const row of result.recordset) {
      totalRows += row.row_count;
      totalSize += row.total_space_mb;

      lines.push(`[${row.schema_name}.${row.table_name}]`);
      lines.push(`  Rows: ${row.row_count.toLocaleString()}`);
      lines.push(`  Size: ${row.total_space_mb} MB (Data: ${row.data_space_mb} MB, Index: ${row.index_space_mb} MB)`);
      if (row.unused_space_mb > 1) {
        lines.push(`  Unused: ${row.unused_space_mb} MB`);
      }
      lines.push('');
    }

    if (result.recordset.length > 1) {
      lines.push('â”€'.repeat(40));
      lines.push(`Total: ${totalRows.toLocaleString()} rows, ${totalSize.toFixed(2)} MB`);
    }

    return lines.join('\n');
  } catch (error) {
    return `Error getting table statistics: ${formatSqlError(error)}`;
  }
}

/**
 * list_tables tool
 * Returns a list of all tables and views in the database
 */

import { executeQuery } from '../db/connection.js';
import { formatTableList, type TableInfo } from '../utils/formatters.js';
import { formatSqlError } from '../utils/query-validator.js';
import { assertSimpleIdentifier, quoteLiteral } from '../utils/sql-safety.js';

interface TableRow {
  TABLE_SCHEMA: string;
  TABLE_NAME: string;
  TABLE_TYPE: string;
}

interface RowCountRow {
  schema_name: string;
  table_name: string;
  row_count: number;
}

export const listTablesDefinition = {
  name: 'list_tables',
  description: 'List all tables and views in the SQL Server database. Returns table names grouped by schema with approximate row counts.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      include_views: {
        type: 'boolean',
        description: 'Include views in the result (default: true)'
      },
      schema: {
        type: 'string',
        description: 'Filter by specific schema name (e.g., "dbo")'
      }
    },
    required: []
  }
};

export async function listTables(args: {
  include_views?: boolean;
  schema?: string;
}): Promise<string> {
  try {
    const includeViews = args.include_views !== false;
    const schemaFilter = args.schema ? assertSimpleIdentifier(args.schema, 'schema') : null;

    // Build query
    let query = `
      SELECT
        TABLE_SCHEMA,
        TABLE_NAME,
        TABLE_TYPE
      FROM INFORMATION_SCHEMA.TABLES
      WHERE 1=1
    `;

    if (!includeViews) {
      query += ` AND TABLE_TYPE = 'BASE TABLE'`;
    }

    if (schemaFilter) {
      query += ` AND TABLE_SCHEMA = ${quoteLiteral(schemaFilter)}`;
    }

    query += ` ORDER BY TABLE_SCHEMA, TABLE_NAME`;

    const result = await executeQuery<TableRow>(query);

    // Get row counts for tables
    const rowCountQuery = `
      SELECT
        s.name as schema_name,
        t.name as table_name,
        p.rows as row_count
      FROM sys.tables t
      INNER JOIN sys.schemas s ON t.schema_id = s.schema_id
      INNER JOIN sys.partitions p ON t.object_id = p.object_id
      WHERE p.index_id IN (0, 1)
      ${schemaFilter ? `AND s.name = ${quoteLiteral(schemaFilter)}` : ''}
    `;

    const rowCounts = await executeQuery<RowCountRow>(rowCountQuery);
    const rowCountMap = new Map<string, number>();
    for (const row of rowCounts.recordset) {
      rowCountMap.set(`${row.schema_name}.${row.table_name}`, row.row_count);
    }

    // Format results
    const tables: TableInfo[] = result.recordset.map(row => ({
      schema: row.TABLE_SCHEMA,
      name: row.TABLE_NAME,
      fullName: `${row.TABLE_SCHEMA}.${row.TABLE_NAME}`,
      type: row.TABLE_TYPE === 'VIEW' ? 'VIEW' : 'TABLE',
      rowCount: rowCountMap.get(`${row.TABLE_SCHEMA}.${row.TABLE_NAME}`)
    }));

    return formatTableList(tables);
  } catch (error) {
    return `Error listing tables: ${formatSqlError(error)}`;
  }
}

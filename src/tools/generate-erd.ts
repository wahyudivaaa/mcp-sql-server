/**
 * generate-erd tool
 * Generate Entity Relationship Diagram from database schema
 */

import { executeQuery } from '../db/connection.js';
import { formatSqlError } from '../utils/query-validator.js';
import { assertSimpleIdentifier, clampInt, quoteLiteral } from '../utils/sql-safety.js';

interface TableInfo {
  TABLE_SCHEMA: string;
  TABLE_NAME: string;
  TABLE_TYPE: string;
}

interface ColumnInfo {
  TABLE_SCHEMA: string;
  TABLE_NAME: string;
  COLUMN_NAME: string;
  DATA_TYPE: string;
  IS_NULLABLE: string;
  IS_PRIMARY_KEY: boolean;
  IS_FOREIGN_KEY: boolean;
}

interface RelationshipInfo {
  FROM_SCHEMA: string;
  FROM_TABLE: string;
  FROM_COLUMN: string;
  TO_SCHEMA: string;
  TO_TABLE: string;
  TO_COLUMN: string;
  RELATIONSHIP_TYPE: string;
}

export const generateErdDefinition = {
  name: 'generate_erd',
  description: 'Generate Entity Relationship Diagram (ERD) from database schema. Returns Mermaid.js ER diagram syntax that can be rendered visually. For large databases, use max_tables to limit output.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      schema: {
        type: 'string',
        description: 'Filter by specific schema (e.g., "dbo"). If not specified, includes all schemas.'
      },
      tables: {
        type: 'string',
        description: 'Comma-separated list of table names to include. If not specified, includes tables with relationships first.'
      },
      include_columns: {
        type: 'boolean',
        description: 'Include column details in the diagram. Default: true'
      },
      max_tables: {
        type: 'number',
        description: 'Maximum number of tables to include. Default: 30 (to prevent diagram size errors)'
      }
    },
    required: []
  }
};

export async function generateErd(args: {
  schema?: string;
  tables?: string;
  include_columns?: boolean;
  max_tables?: number;
}): Promise<string> {
  try {
    const includeColumns = args.include_columns !== false;
    const maxTables = clampInt(args.max_tables, 1, 20, 10);

    // Build WHERE clauses
    let tableFilter = '';
    if (args.schema) {
      tableFilter += ` AND t.TABLE_SCHEMA = ${quoteLiteral(assertSimpleIdentifier(args.schema, 'schema'))}`;
    }
    if (args.tables) {
      const tableNames = args.tables
        .split(',')
        .map(t => assertSimpleIdentifier(t, 'table name'))
        .slice(0, maxTables);
      if (tableNames.length === 0) {
        return 'No valid table names were provided.';
      }
      const tableList = tableNames.map(t => quoteLiteral(t)).join(',');
      tableFilter += ` AND t.TABLE_NAME IN (${tableList})`;
    }

    // Query 1: Get tables - prioritize those with relationships
    const tablesQuery = `
      WITH TableRanked AS (
        SELECT
          t.TABLE_SCHEMA,
          t.TABLE_NAME,
          t.TABLE_TYPE,
          (SELECT COUNT(*) FROM sys.foreign_keys fk
           WHERE OBJECT_NAME(fk.parent_object_id) = t.TABLE_NAME
              OR OBJECT_NAME(fk.referenced_object_id) = t.TABLE_NAME) as rel_count
        FROM INFORMATION_SCHEMA.TABLES t
        WHERE t.TABLE_TYPE = 'BASE TABLE'
        ${tableFilter}
      )
      SELECT TOP ${maxTables} TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE
      FROM TableRanked
      ORDER BY rel_count DESC, TABLE_NAME
    `;

    const tablesResult = await executeQuery<TableInfo>(tablesQuery);

    if (tablesResult.recordset.length === 0) {
      return 'No tables found in the database matching the criteria.';
    }

    // Track included tables for filtering relationships
    const includedTables = new Set(tablesResult.recordset.map(t => t.TABLE_NAME));
    const includedTableList = tablesResult.recordset.map(t => quoteLiteral(t.TABLE_NAME)).join(',');

    // Query 2: Get columns with PK/FK info
    const columnsQuery = `
      SELECT
        c.TABLE_SCHEMA,
        c.TABLE_NAME,
        c.COLUMN_NAME,
        c.DATA_TYPE,
        c.IS_NULLABLE,
        CASE WHEN pk.COLUMN_NAME IS NOT NULL THEN 1 ELSE 0 END AS IS_PRIMARY_KEY,
        CASE WHEN fk.COLUMN_NAME IS NOT NULL THEN 1 ELSE 0 END AS IS_FOREIGN_KEY
      FROM INFORMATION_SCHEMA.COLUMNS c
      LEFT JOIN (
        SELECT ku.TABLE_SCHEMA, ku.TABLE_NAME, ku.COLUMN_NAME
        FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
        JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE ku
          ON tc.CONSTRAINT_NAME = ku.CONSTRAINT_NAME
        WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
      ) pk ON c.TABLE_SCHEMA = pk.TABLE_SCHEMA
          AND c.TABLE_NAME = pk.TABLE_NAME
          AND c.COLUMN_NAME = pk.COLUMN_NAME
      LEFT JOIN (
        SELECT ku.TABLE_SCHEMA, ku.TABLE_NAME, ku.COLUMN_NAME
        FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
        JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE ku
          ON tc.CONSTRAINT_NAME = ku.CONSTRAINT_NAME
        WHERE tc.CONSTRAINT_TYPE = 'FOREIGN KEY'
      ) fk ON c.TABLE_SCHEMA = fk.TABLE_SCHEMA
          AND c.TABLE_NAME = fk.TABLE_NAME
          AND c.COLUMN_NAME = fk.COLUMN_NAME
      WHERE EXISTS (
        SELECT 1 FROM INFORMATION_SCHEMA.TABLES t
        WHERE t.TABLE_SCHEMA = c.TABLE_SCHEMA
          AND t.TABLE_NAME = c.TABLE_NAME
          AND t.TABLE_TYPE = 'BASE TABLE'
          ${tableFilter}
      )
        AND c.TABLE_NAME IN (${includedTableList})
      ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION
    `;

    const columnsResult = await executeQuery<ColumnInfo>(columnsQuery);

    // Query 3: Get relationships
    const relationshipsQuery = `
      SELECT
        OBJECT_SCHEMA_NAME(fk.parent_object_id) as FROM_SCHEMA,
        OBJECT_NAME(fk.parent_object_id) as FROM_TABLE,
        COL_NAME(fkc.parent_object_id, fkc.parent_column_id) as FROM_COLUMN,
        OBJECT_SCHEMA_NAME(fkc.referenced_object_id) as TO_SCHEMA,
        OBJECT_NAME(fkc.referenced_object_id) as TO_TABLE,
        COL_NAME(fkc.referenced_object_id, fkc.referenced_column_id) as TO_COLUMN,
        CASE
          WHEN fk.delete_referential_action = 0 THEN 'NO ACTION'
          WHEN fk.delete_referential_action = 1 THEN 'CASCADE'
          ELSE 'SET NULL'
        END as RELATIONSHIP_TYPE
      FROM sys.foreign_keys fk
      JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
      ORDER BY FROM_SCHEMA, FROM_TABLE
    `;

    const relationshipsResult = await executeQuery<RelationshipInfo>(relationshipsQuery);

    // Build Mermaid ERD
    const lines: string[] = [];
    lines.push('erDiagram');

    // Group columns by table
    const tableColumns = new Map<string, ColumnInfo[]>();
    for (const col of columnsResult.recordset) {
      const key = `${col.TABLE_SCHEMA}.${col.TABLE_NAME}`;
      const existing = tableColumns.get(key) || [];
      existing.push(col);
      tableColumns.set(key, existing);
    }

    // Add tables with columns
    for (const table of tablesResult.recordset) {
      const tableKey = `${table.TABLE_SCHEMA}.${table.TABLE_NAME}`;
      const safeName = table.TABLE_NAME.replace(/[^a-zA-Z0-9_]/g, '_');

      if (includeColumns) {
        const columns = tableColumns.get(tableKey) || [];
        if (columns.length > 0) {
          lines.push(`    ${safeName} {`);
          for (const col of columns.slice(0, 10)) { // Limit to 10 columns for readability
            // Build attribute markers - Mermaid requires comma-separated values
            const markers: string[] = [];
            if (col.IS_PRIMARY_KEY) markers.push('PK');
            if (col.IS_FOREIGN_KEY) markers.push('FK');
            const markerStr = markers.length > 0 ? ' "' + markers.join(',') + '"' : '';

            const dataType = col.DATA_TYPE.replace(/[^a-zA-Z0-9]/g, '');
            const safeName = col.COLUMN_NAME.replace(/[^a-zA-Z0-9_]/g, '_');
            lines.push(`        ${dataType} ${safeName}${markerStr}`);
          }
          if (columns.length > 10) {
            lines.push(`        string _more_${columns.length - 10}_columns`);
          }
          lines.push('    }');
        }
      }
    }

    // Add relationships - only between included tables
    const addedRelationships = new Set<string>();
    for (const rel of relationshipsResult.recordset) {
      // Only include relationships where both tables are in our set
      if (!includedTables.has(rel.FROM_TABLE) || !includedTables.has(rel.TO_TABLE)) {
        continue;
      }

      const fromTable = rel.FROM_TABLE.replace(/[^a-zA-Z0-9_]/g, '_');
      const toTable = rel.TO_TABLE.replace(/[^a-zA-Z0-9_]/g, '_');
      const relKey = `${fromTable}-${toTable}`;

      // Skip duplicates and self-references
      if (addedRelationships.has(relKey) || fromTable === toTable) continue;
      addedRelationships.add(relKey);

      // Mermaid relationship syntax: ||--o{ (one-to-many)
      lines.push(`    ${toTable} ||--o{ ${fromTable} : "has"`);
    }

    // Build summary
    const summary = [
      '',
      `%% ERD Summary`,
      `%% Tables shown: ${tablesResult.recordset.length} (max: ${maxTables})`,
      `%% Relationships: ${addedRelationships.size}`,
      `%% Generated: ${new Date().toISOString()}`,
      `%% Note: Tables with most relationships are prioritized`
    ];

    return lines.join('\n') + '\n' + summary.join('\n');
  } catch (error) {
    return `Error generating ERD: ${formatSqlError(error)}`;
  }
}

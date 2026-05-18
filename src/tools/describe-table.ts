/**
 * describe_table tool
 * Returns detailed schema information for a specific table
 */

import { executeQuery } from '../db/connection.js';
import {
  formatTableDescription,
  type ColumnInfo,
  type RelationshipInfo
} from '../utils/formatters.js';
import { formatSqlError } from '../utils/query-validator.js';
import { formatTwoPartName, parseSchemaObjectName, quoteLiteral } from '../utils/sql-safety.js';

interface ColumnRow {
  COLUMN_NAME: string;
  DATA_TYPE: string;
  CHARACTER_MAXIMUM_LENGTH: number | null;
  NUMERIC_PRECISION: number | null;
  NUMERIC_SCALE: number | null;
  IS_NULLABLE: string;
  COLUMN_DEFAULT: string | null;
  IS_IDENTITY: number;
  IS_PRIMARY_KEY: number;
}

interface FKRow {
  CONSTRAINT_NAME: string;
  COLUMN_NAME: string;
  REFERENCED_TABLE: string;
  REFERENCED_COLUMN: string;
}

export const describeTableDefinition = {
  name: 'describe_table',
  description: 'Get detailed schema information for a specific table including columns, data types, primary keys, identity columns, and foreign key relationships.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      table_name: {
        type: 'string',
        description: 'Name of the table to describe. Can include schema prefix (e.g., "dbo.Users" or just "Users")'
      }
    },
    required: ['table_name']
  }
};

export async function describeTable(args: {
  table_name: string;
}): Promise<string> {
  try {
    const table = parseSchemaObjectName(args.table_name);
    const fullName = formatTwoPartName(table);

    // Query column information
    const columnQuery = `
      SELECT
        c.COLUMN_NAME,
        c.DATA_TYPE,
        c.CHARACTER_MAXIMUM_LENGTH,
        c.NUMERIC_PRECISION,
        c.NUMERIC_SCALE,
        c.IS_NULLABLE,
        c.COLUMN_DEFAULT,
        CASE WHEN ic.object_id IS NOT NULL THEN 1 ELSE 0 END as IS_IDENTITY,
        CASE WHEN pk.COLUMN_NAME IS NOT NULL THEN 1 ELSE 0 END as IS_PRIMARY_KEY
      FROM INFORMATION_SCHEMA.COLUMNS c
      LEFT JOIN sys.identity_columns ic
        ON ic.object_id = OBJECT_ID(c.TABLE_SCHEMA + '.' + c.TABLE_NAME)
        AND ic.name = c.COLUMN_NAME
      LEFT JOIN (
        SELECT ku.TABLE_SCHEMA, ku.TABLE_NAME, ku.COLUMN_NAME
        FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
        JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE ku
          ON tc.CONSTRAINT_NAME = ku.CONSTRAINT_NAME
        WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
      ) pk ON pk.TABLE_SCHEMA = c.TABLE_SCHEMA
          AND pk.TABLE_NAME = c.TABLE_NAME
          AND pk.COLUMN_NAME = c.COLUMN_NAME
      WHERE c.TABLE_SCHEMA = ${quoteLiteral(table.schema)}
        AND c.TABLE_NAME = ${quoteLiteral(table.name)}
      ORDER BY c.ORDINAL_POSITION
    `;

    const columnResult = await executeQuery<ColumnRow>(columnQuery);

    if (columnResult.recordset.length === 0) {
      return `Table '${args.table_name}' not found. Please check the table name and schema.`;
    }

    // Query foreign keys
    const fkQuery = `
      SELECT
        fk.name as CONSTRAINT_NAME,
        COL_NAME(fkc.parent_object_id, fkc.parent_column_id) as COLUMN_NAME,
        OBJECT_SCHEMA_NAME(fkc.referenced_object_id) + '.' + OBJECT_NAME(fkc.referenced_object_id) as REFERENCED_TABLE,
        COL_NAME(fkc.referenced_object_id, fkc.referenced_column_id) as REFERENCED_COLUMN
      FROM sys.foreign_keys fk
      JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
      WHERE fk.parent_object_id = OBJECT_ID(${quoteLiteral(fullName)})
    `;

    const fkResult = await executeQuery<FKRow>(fkQuery);

    // Format column info
    const columns: ColumnInfo[] = columnResult.recordset.map(row => ({
      name: row.COLUMN_NAME,
      type: row.DATA_TYPE,
      maxLength: row.CHARACTER_MAXIMUM_LENGTH,
      precision: row.NUMERIC_PRECISION,
      scale: row.NUMERIC_SCALE,
      isNullable: row.IS_NULLABLE === 'YES',
      isPrimaryKey: row.IS_PRIMARY_KEY === 1,
      isIdentity: row.IS_IDENTITY === 1,
      defaultValue: row.COLUMN_DEFAULT
    }));

    // Format relationships
    const relationships: RelationshipInfo[] = fkResult.recordset.map(row => ({
      constraintName: row.CONSTRAINT_NAME,
      fromTable: fullName,
      fromColumn: row.COLUMN_NAME,
      toTable: row.REFERENCED_TABLE,
      toColumn: row.REFERENCED_COLUMN
    }));

    return formatTableDescription(fullName, columns, relationships);
  } catch (error) {
    return `Error describing table: ${formatSqlError(error)}`;
  }
}

/**
 * get_relationships tool
 * Get foreign key relationships for tables
 */

import { executeQuery } from '../db/connection.js';
import { formatSqlError } from '../utils/query-validator.js';
import { parseSchemaObjectName, quoteLiteral } from '../utils/sql-safety.js';

interface RelationshipRow {
  FK_NAME: string;
  FROM_SCHEMA: string;
  FROM_TABLE: string;
  FROM_COLUMN: string;
  TO_SCHEMA: string;
  TO_TABLE: string;
  TO_COLUMN: string;
}

export const getRelationshipsDefinition = {
  name: 'get_relationships',
  description: 'Get foreign key relationships between tables. Can show all relationships in the database or filter by a specific table.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      table_name: {
        type: 'string',
        description: 'Optional table name to filter relationships. Shows all relationships if not specified.'
      }
    },
    required: []
  }
};

export async function getRelationships(args: {
  table_name?: string;
}): Promise<string> {
  try {
    let whereClause = '';

    if (args.table_name) {
      const table = parseSchemaObjectName(args.table_name);

      whereClause = `
        WHERE (
          (OBJECT_SCHEMA_NAME(fk.parent_object_id) = ${quoteLiteral(table.schema)}
           AND OBJECT_NAME(fk.parent_object_id) = ${quoteLiteral(table.name)})
          OR
          (OBJECT_SCHEMA_NAME(fkc.referenced_object_id) = ${quoteLiteral(table.schema)}
           AND OBJECT_NAME(fkc.referenced_object_id) = ${quoteLiteral(table.name)})
        )
      `;
    }

    const query = `
      SELECT
        fk.name as FK_NAME,
        OBJECT_SCHEMA_NAME(fk.parent_object_id) as FROM_SCHEMA,
        OBJECT_NAME(fk.parent_object_id) as FROM_TABLE,
        COL_NAME(fkc.parent_object_id, fkc.parent_column_id) as FROM_COLUMN,
        OBJECT_SCHEMA_NAME(fkc.referenced_object_id) as TO_SCHEMA,
        OBJECT_NAME(fkc.referenced_object_id) as TO_TABLE,
        COL_NAME(fkc.referenced_object_id, fkc.referenced_column_id) as TO_COLUMN
      FROM sys.foreign_keys fk
      JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
      ${whereClause}
      ORDER BY FROM_SCHEMA, FROM_TABLE, TO_TABLE
    `;

    const result = await executeQuery<RelationshipRow>(query);

    if (result.recordset.length === 0) {
      if (args.table_name) {
        return `No foreign key relationships found for table '${args.table_name}'.`;
      }
      return 'No foreign key relationships found in the database.';
    }

    // Group by source table
    const byTable = new Map<string, RelationshipRow[]>();
    for (const row of result.recordset) {
      const key = `${row.FROM_SCHEMA}.${row.FROM_TABLE}`;
      const existing = byTable.get(key) || [];
      existing.push(row);
      byTable.set(key, existing);
    }

    // Format output
    const lines: string[] = [];
    lines.push(`Foreign Key Relationships${args.table_name ? ` for ${args.table_name}` : ''}`);
    lines.push('â•'.repeat(50));

    for (const [table, rels] of byTable) {
      lines.push(`\n[${table}]`);
      for (const rel of rels) {
        lines.push(`  ${rel.FROM_COLUMN} â†’ ${rel.TO_SCHEMA}.${rel.TO_TABLE}.${rel.TO_COLUMN}`);
        lines.push(`    (FK: ${rel.FK_NAME})`);
      }
    }

    lines.push(`\nTotal: ${result.recordset.length} relationship(s)`);

    return lines.join('\n');
  } catch (error) {
    return `Error getting relationships: ${formatSqlError(error)}`;
  }
}

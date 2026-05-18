/**
 * get_triggers tool
 * Lists triggers on tables
 */

import { executeQuery } from '../db/connection.js';
import { formatSqlError } from '../utils/query-validator.js';
import { parseSchemaObjectName, quoteLiteral } from '../utils/sql-safety.js';

interface TriggerRow {
  trigger_name: string;
  table_schema: string;
  table_name: string;
  trigger_type: string;
  is_disabled: boolean;
  trigger_events: string;
}

export const getTriggersDefinition = {
  name: 'get_triggers',
  description: 'List triggers on tables. Helps understand side effects that occur on INSERT/UPDATE/DELETE operations.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      table_name: {
        type: 'string',
        description: 'Optional: Filter triggers for a specific table. Shows all triggers if not specified.'
      }
    },
    required: []
  }
};

export async function getTriggers(args: {
  table_name?: string;
}): Promise<string> {
  try {
    let whereClause = '';

    if (args.table_name) {
      const table = parseSchemaObjectName(args.table_name);
      whereClause = `WHERE OBJECT_SCHEMA_NAME(t.parent_id) = ${quoteLiteral(table.schema)} AND OBJECT_NAME(t.parent_id) = ${quoteLiteral(table.name)}`;
    }

    const query = `
      SELECT
        t.name as trigger_name,
        OBJECT_SCHEMA_NAME(t.parent_id) as table_schema,
        OBJECT_NAME(t.parent_id) as table_name,
        CASE WHEN t.is_instead_of_trigger = 1 THEN 'INSTEAD OF' ELSE 'AFTER' END as trigger_type,
        t.is_disabled,
        STUFF((
          SELECT ', ' + te.type_desc
          FROM sys.trigger_events te
          WHERE te.object_id = t.object_id
          FOR XML PATH('')
        ), 1, 2, '') as trigger_events
      FROM sys.triggers t
      ${whereClause}
      ORDER BY table_schema, table_name, trigger_name
    `;

    const result = await executeQuery<TriggerRow>(query);

    if (result.recordset.length === 0) {
      return args.table_name
        ? `No triggers found on table '${args.table_name}'.`
        : 'No triggers found in this database.';
    }

    const lines: string[] = [];
    lines.push(`Triggers (${result.recordset.length} found):`);
    lines.push('â•'.repeat(60));

    // Group by table
    const byTable = new Map<string, TriggerRow[]>();
    for (const row of result.recordset) {
      const key = `${row.table_schema}.${row.table_name}`;
      const existing = byTable.get(key) || [];
      existing.push(row);
      byTable.set(key, existing);
    }

    for (const [table, triggers] of byTable) {
      lines.push('');
      lines.push(`[${table}]`);
      for (const tr of triggers) {
        const status = tr.is_disabled ? ' (DISABLED)' : '';
        lines.push(`  â€¢ ${tr.trigger_name}${status}`);
        lines.push(`    ${tr.trigger_type}: ${tr.trigger_events}`);
      }
    }

    return lines.join('\n');
  } catch (error) {
    return `Error getting triggers: ${formatSqlError(error)}`;
  }
}

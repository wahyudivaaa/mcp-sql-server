/**
 * get_views_definition tool
 * Gets the SQL definition behind a view
 */

import { executeQuery } from '../db/connection.js';
import { formatSqlError } from '../utils/query-validator.js';
import { formatTwoPartName, parseSchemaObjectName, quoteLiteral } from '../utils/sql-safety.js';

export const getViewsDefinitionDefinition = {
  name: 'get_view_definition',
  description: 'Get the SQL definition (source code) of a view. Useful for understanding complex views without guessing their logic.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      view_name: {
        type: 'string',
        description: 'Name of the view to get definition for. Can include schema prefix.'
      }
    },
    required: ['view_name']
  }
};

export async function getViewDefinition(args: {
  view_name: string;
}): Promise<string> {
  try {
    const view = parseSchemaObjectName(args.view_name);
    const fullName = formatTwoPartName(view);

    // First check if it's actually a view
    const checkQuery = `
      SELECT type_desc
      FROM sys.objects
      WHERE object_id = OBJECT_ID(${quoteLiteral(fullName)})
    `;

    const checkResult = await executeQuery<{ type_desc: string }>(checkQuery);

    if (checkResult.recordset.length === 0) {
      return `Object '${args.view_name}' not found.`;
    }

    if (checkResult.recordset[0].type_desc !== 'VIEW') {
      return `'${args.view_name}' is not a view (it's a ${checkResult.recordset[0].type_desc}).`;
    }

    // Get the view definition
    const query = `
      SELECT OBJECT_DEFINITION(OBJECT_ID(${quoteLiteral(fullName)})) as definition
    `;

    const result = await executeQuery<{ definition: string }>(query);

    if (!result.recordset[0]?.definition) {
      return `View definition for '${args.view_name}' is not available (might be encrypted or permission denied).`;
    }

    const lines: string[] = [];
    lines.push(`View Definition: ${fullName}`);
    lines.push('â•'.repeat(60));
    lines.push('');
    lines.push('```sql');
    lines.push(result.recordset[0].definition);
    lines.push('```');

    return lines.join('\n');
  } catch (error) {
    return `Error getting view definition: ${formatSqlError(error)}`;
  }
}

/**
 * validate_query tool
 * Validates MCP safety rules without touching the database
 */

import { validateQuery as checkQuerySafety } from '../utils/query-validator.js';

export const validateQueryDefinition = {
  name: 'validate_query',
  description: 'Validate SQL query safety locally without executing it or connecting to SQL Server. This does not validate table/column existence.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      query: {
        type: 'string',
        description: 'The SQL query to validate'
      }
    },
    required: ['query']
  }
};

export async function validateQueryTool(args: {
  query: string;
}): Promise<string> {
  const lines: string[] = [];
  lines.push('Query Validation Results');
  lines.push('='.repeat(50));
  lines.push('');

  const safetyCheck = checkQuerySafety(args.query);
  if (!safetyCheck.isValid) {
    lines.push('SAFETY CHECK FAILED');
    lines.push(`  ${safetyCheck.error}`);
    lines.push('');
    lines.push('No SQL was sent to the database.');
    return lines.join('\n');
  }

  lines.push('Safety check passed (read-only).');
  lines.push('No SQL was sent to the database.');

  if (safetyCheck.modifiedQuery && safetyCheck.modifiedQuery !== args.query) {
    lines.push('');
    lines.push('Note: Row limit (TOP 100) will be auto-applied by execute_query.');
  }

  lines.push('');
  lines.push('Note: This local check does not validate SQL syntax, table names, or column names.');

  return lines.join('\n');
}

/**
 * use_database tool
 * Switch the active database connection
 */

import { switchDatabase, getActiveDatabase } from '../db/connection.js';
import { formatSqlError } from '../utils/query-validator.js';

export const useDatabaseDefinition = {
  name: 'use_database',
  description: 'Switch to a different database on the current SQL Server. All subsequent queries will run against this database.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      database_name: {
        type: 'string',
        description: 'Name of the database to switch to'
      }
    },
    required: ['database_name']
  }
};

export async function useDatabase(args: {
  database_name: string;
}): Promise<string> {
  try {
    const previousDb = getActiveDatabase();
    await switchDatabase(args.database_name);

    const lines: string[] = [];
    lines.push('Database switched successfully!');
    lines.push('â•'.repeat(50));
    lines.push('');
    lines.push(`  Previous: ${previousDb || '(none)'}`);
    lines.push(`  Current:  ${args.database_name} â† ACTIVE`);
    lines.push('');
    lines.push('All subsequent queries will run against this database.');

    return lines.join('\n');
  } catch (error) {
    return `Error switching database: ${formatSqlError(error)}`;
  }
}

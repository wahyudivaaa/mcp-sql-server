/**
 * list_databases tool
 * Returns a list of all databases on the SQL Server instance
 */

import { listAllDatabases, getActiveDatabase } from '../db/connection.js';
import { formatSqlError } from '../utils/query-validator.js';

export const listDatabasesDefinition = {
  name: 'list_databases',
  description: 'List all databases on the SQL Server instance. Shows database name, status, size, and indicates which one is currently active.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      include_system: {
        type: 'boolean',
        description: 'Include system databases (master, tempdb, model, msdb). Default: false'
      }
    },
    required: []
  }
};

export async function listDatabases(args: {
  include_system?: boolean;
}): Promise<string> {
  try {
    const includeSystem = args.include_system === true;
    const databases = await listAllDatabases();
    const activeDb = getActiveDatabase();

    // Filter system databases if requested
    const filtered = includeSystem
      ? databases
      : databases.filter(db => !db.isSystem);

    if (filtered.length === 0) {
      return 'No user databases found on this server.';
    }

    const lines: string[] = [];
    lines.push(`Databases on server (${filtered.length} found):`);
    lines.push('â•'.repeat(50));
    lines.push('');

    for (const db of filtered) {
      const isActive = db.name === activeDb ? ' â† ACTIVE' : '';
      const status = db.state !== 'ONLINE' ? ` [${db.state}]` : '';
      const size = db.sizeGB > 0 ? ` (${db.sizeGB} GB)` : '';
      const system = db.isSystem ? ' [SYSTEM]' : '';

      lines.push(`  â€¢ ${db.name}${size}${status}${system}${isActive}`);
    }

    lines.push('');
    lines.push(`Current active database: ${activeDb}`);
    lines.push('Use "use_database" tool to switch to a different database.');

    return lines.join('\n');
  } catch (error) {
    return `Error listing databases: ${formatSqlError(error)}`;
  }
}

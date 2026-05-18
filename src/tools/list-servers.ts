/**
 * list_servers tool
 * Lists all configured SQL Server instances from servers.json
 */

import { getServersList, getCurrentServer } from '../db/connection.js';
import { formatSqlError } from '../utils/query-validator.js';

export const listServersDefinition = {
  name: 'list_servers',
  description: 'List all configured SQL Server instances from servers.json. Shows alias, description, and connection status.',
  inputSchema: {
    type: 'object' as const,
    properties: {},
    required: []
  }
};

export async function listServers(): Promise<string> {
  try {
    const servers = getServersList();
    const current = getCurrentServer();

    if (servers.length === 0) {
      return 'No servers configured. Please add servers to servers.json file.';
    }

    const lines: string[] = [];
    lines.push(`Configured SQL Servers (${servers.length}):`);
    lines.push('â•'.repeat(60));
    lines.push('');

    for (const server of servers) {
      const isActive = current.server?.alias === server.alias;
      const activeMarker = isActive ? ' â† CONNECTED' : '';
      const dbInfo = isActive ? ` [${current.database}]` : '';

      lines.push(`[${server.alias}]${activeMarker}`);
      if (server.description) {
        lines.push(`  Description: ${server.description}`);
      }
      lines.push(`  Server: ${server.server}`);
      lines.push(`  Default DB: ${server.default_database}${dbInfo}`);
      lines.push('');
    }

    lines.push('â”€'.repeat(40));
    lines.push('Use "switch_server" to connect to a different server.');

    return lines.join('\n');
  } catch (error) {
    return `Error listing servers: ${formatSqlError(error)}`;
  }
}

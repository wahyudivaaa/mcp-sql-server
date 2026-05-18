/**
 * switch_server tool
 * Switches to a different SQL Server instance
 */

import { connectToServer, getCurrentServer } from '../db/connection.js';
import { formatSqlError } from '../utils/query-validator.js';

export const switchServerDefinition = {
  name: 'switch_server',
  description: 'Switch to a different SQL Server instance by alias. Use list_servers to see available servers.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      alias: {
        type: 'string',
        description: 'Alias of the server to connect to (e.g., "Pusat", "Cabang Denpasar")'
      },
      database: {
        type: 'string',
        description: 'Optional: Specific database to connect to. Uses server default if not specified.'
      }
    },
    required: ['alias']
  }
};

export async function switchServer(args: {
  alias: string;
  database?: string;
}): Promise<string> {
  try {
    const previous = getCurrentServer();
    const previousInfo = previous.server
      ? `${previous.server.alias} (${previous.database})`
      : '(none)';

    const result = await connectToServer(args.alias, args.database);

    const current = getCurrentServer();

    const lines: string[] = [];
    lines.push('Server switched successfully!');
    lines.push('â•'.repeat(50));
    lines.push('');
    lines.push(`  Previous: ${previousInfo}`);
    lines.push(`  Current:  ${current.server?.alias} (${current.server?.server}) â†’ ${current.database}`);
    lines.push('');
    lines.push('All subsequent queries will run against this server.');

    return lines.join('\n');
  } catch (error) {
    return `Error switching server: ${formatSqlError(error)}`;
  }
}

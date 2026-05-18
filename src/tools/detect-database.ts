/**
 * detect_database tool
 * Auto-detects database configuration from PHP config files in a workspace
 */

import { detectDatabaseConfigs, PHPDatabaseConfig, ParseResult } from '../utils/php-config-parser.js';
import { connectToServer, getServersList } from '../db/connection.js';


export const detectDatabaseDefinition = {
  name: 'detect_database',
  description: 'Auto-detect database configuration from PHP config files (CodeIgniter style) in a workspace folder. Can automatically connect to the detected database.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      workspace_path: {
        type: 'string',
        description: 'Path to the workspace folder to scan for database.php config files'
      },
      auto_connect: {
        type: 'boolean',
        description: 'If true, automatically connect to the detected active database. Default: false'
      },
      prefer_group: {
        type: 'string',
        description: 'Optional: Prefer a specific database group name (e.g., "FO", "BO_1"). If not specified, uses $active_group from config.'
      }
    },
    required: ['workspace_path']
  }
};

export async function detectDatabase(args: {
  workspace_path: string;
  auto_connect?: boolean;
  prefer_group?: string;
}): Promise<string> {
  const lines: string[] = [];

  try {
    // Scan workspace for PHP config files
    const results = await detectDatabaseConfigs(args.workspace_path);

    if (results.length === 0) {
      lines.push('No PHP Database Config Found');
      lines.push('â•'.repeat(50));
      lines.push('');
      lines.push(`ðŸ“ Searched in: ${args.workspace_path}`);
      lines.push('');
      lines.push('Patterns searched:');
      lines.push('  â€¢ **/config/database.php');
      lines.push('  â€¢ **/application/config/database.php');
      lines.push('  â€¢ **/public/production/*/config/database.php');
      lines.push('');
      lines.push('ðŸ’¡ Make sure your workspace contains a CodeIgniter-style database.php file.');
      return lines.join('\n');
    }

    lines.push('Detected PHP Database Config');
    lines.push('â•'.repeat(50));
    lines.push('');

    let targetConfig: PHPDatabaseConfig | null = null;
    let targetResult: ParseResult | null = null;

    for (const result of results) {
      lines.push(`ðŸ“ Config File: ${result.filePath}`);
      lines.push(`ðŸ“Š Active Group: ${result.activeGroup || '(not set)'}`);
      lines.push('');
      lines.push('Available Connections:');
      lines.push('â”€'.repeat(40));

      for (const config of result.configs) {
        const isPreferred = args.prefer_group
          ? config.groupName.toLowerCase() === args.prefer_group.toLowerCase()
          : config.isActive;

        if (isPreferred && !targetConfig) {
          targetConfig = config;
          targetResult = result;
        }

        const activeMarker = config.isActive ? ' (ACTIVE)' : '';
        const preferMarker = isPreferred ? 'âœ“ ' : '  ';

        lines.push(`${preferMarker}${config.groupName}${activeMarker}`);
        lines.push(`    â€¢ Server: ${config.hostname}:${config.port}`);
        lines.push(`    â€¢ Database: ${config.database}`);
        lines.push(`    â€¢ Driver: ${config.dbdriver}`);
        lines.push(`    â€¢ User: ${config.username}`);
        lines.push('');
      }
    }

    // Auto-connect if requested
    if (args.auto_connect && targetConfig) {
      lines.push('â”€'.repeat(40));

      try {
        // Check if this matches any configured server
        const servers = getServersList();
        const matchingServer = servers.find(s =>
          s.server === targetConfig!.hostname ||
          s.server.includes(targetConfig!.hostname.replace('(local)', 'localhost'))
        );

        if (matchingServer) {
          // Use existing server config
          await connectToServer(matchingServer.alias, targetConfig.database);
          lines.push(`ðŸ”— Connected via: ${matchingServer.alias}`);
          lines.push(`   Database: ${targetConfig.database}`);
        } else {
          // Need to add server to config
          lines.push('âš ï¸  No matching server found in servers.json');
          lines.push('');
          lines.push('To connect, add this server to servers.json:');
          lines.push('```json');
          lines.push('{');
          lines.push(`  "alias": "${targetConfig.groupName}",`);
          lines.push(`  "server": "${targetConfig.hostname}",`);
          lines.push(`  "port": ${targetConfig.port},`);
          lines.push(`  "user": "${targetConfig.username}",`);
          lines.push(`  "password": "${targetConfig.password}",`);
          lines.push(`  "database": "${targetConfig.database}",`);
          lines.push('  "options": { "encrypt": false, "trustServerCertificate": true }');
          lines.push('}');
          lines.push('```');
        }
      } catch (error) {
        lines.push(`âŒ Failed to connect: ${error instanceof Error ? error.message : String(error)}`);
      }
    } else if (args.auto_connect && !targetConfig) {
      lines.push('âš ï¸  No database config found to connect to.');
    }

    return lines.join('\n');
  } catch (error) {
    return `Error detecting database config: ${error instanceof Error ? error.message : String(error)}`;
  }
}

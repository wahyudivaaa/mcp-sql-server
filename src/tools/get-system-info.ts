/**
 * get_system_info tool
 * Returns SQL Server version and database information
 */

import { executeQuery, getCurrentDatabase, getCurrentServer } from '../db/connection.js';
import { formatSqlError } from '../utils/query-validator.js';

interface VersionRow {
  ProductVersion: string;
  ProductLevel: string;
  Edition: string;
  MachineName: string;
  ServerName: string;
}

interface DbInfoRow {
  name: string;
  state_desc: string;
  recovery_model_desc: string;
  collation_name: string;
  compatibility_level: number;
}

export const getSystemInfoDefinition = {
  name: 'get_system_info',
  description: 'Get SQL Server system information including version, edition, and current database details.',
  inputSchema: {
    type: 'object' as const,
    properties: {},
    required: []
  }
};

export async function getSystemInfo(): Promise<string> {
  try {
    // Get SQL Server version info
    const versionQuery = `
      SELECT
        SERVERPROPERTY('ProductVersion') as ProductVersion,
        SERVERPROPERTY('ProductLevel') as ProductLevel,
        SERVERPROPERTY('Edition') as Edition,
        SERVERPROPERTY('MachineName') as MachineName,
        SERVERPROPERTY('ServerName') as ServerName
    `;

    const versionResult = await executeQuery<VersionRow>(versionQuery);
    const version = versionResult.recordset[0];

    // Get current database info
    const currentDb = await getCurrentDatabase();

    const dbInfoQuery = `
      SELECT
        name,
        state_desc,
        recovery_model_desc,
        collation_name,
        compatibility_level
      FROM sys.databases
      WHERE name = DB_NAME()
    `;

    const dbResult = await executeQuery<DbInfoRow>(dbInfoQuery);
    const dbInfo = dbResult.recordset[0];

    // Get table/view counts
    const countsQuery = `
      SELECT
        (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE = 'BASE TABLE') as TableCount,
        (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_TYPE = 'VIEW') as ViewCount
    `;

    const countsResult = await executeQuery<{ TableCount: number; ViewCount: number }>(countsQuery);
    const counts = countsResult.recordset[0];

    // Get current server config for description
    const serverInfo = getCurrentServer();

    // Format output
    const lines: string[] = [];
    lines.push('SQL Server System Information');
    lines.push('â•'.repeat(50));
    lines.push('');
    lines.push('Server:');
    if (serverInfo.server?.description) {
      lines.push(`  â€¢ Description: ${serverInfo.server.description}`);
    }
    lines.push(`  â€¢ Version: SQL Server ${version.ProductVersion} (${version.ProductLevel})`);
    lines.push(`  â€¢ Edition: ${version.Edition}`);
    lines.push(`  â€¢ Server Name: ${version.ServerName}`);
    lines.push(`  â€¢ Machine: ${version.MachineName}`);
    lines.push('');
    lines.push(`Current Database: ${currentDb}`);
    lines.push(`  â€¢ State: ${dbInfo.state_desc}`);
    lines.push(`  â€¢ Recovery Model: ${dbInfo.recovery_model_desc}`);
    lines.push(`  â€¢ Collation: ${dbInfo.collation_name}`);
    lines.push(`  â€¢ Compatibility Level: ${dbInfo.compatibility_level}`);
    lines.push('');
    lines.push('Objects:');
    lines.push(`  â€¢ Tables: ${counts.TableCount}`);
    lines.push(`  â€¢ Views: ${counts.ViewCount}`);

    return lines.join('\n');
  } catch (error) {
    return `Error getting system info: ${formatSqlError(error)}`;
  }
}

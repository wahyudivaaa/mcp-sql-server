/**
 * PHP Database Config Parser
 *
 * Parses CodeIgniter-style database.php config files
 * to extract database connection information.
 */

import fs from 'fs';
import path from 'path';
import { glob } from 'glob';

export interface PHPDatabaseConfig {
  groupName: string;      // e.g., 'FO', 'BO_1'
  hostname: string;       // e.g., '119.2.51.198'
  port: string;           // e.g., '1433'
  username: string;       // e.g., 'metta'
  password: string;       // e.g., 'qwerty678'
  database: string;       // e.g., 'METTA_KLINIK_BALI_SEHAT'
  dbdriver: string;       // e.g., 'sqlsrv'
  isActive: boolean;      // true if this is $active_group
}

export interface ParseResult {
  filePath: string;
  activeGroup: string;
  configs: PHPDatabaseConfig[];
}

/**
 * Extract a string value from PHP array syntax
 * Handles: 'value', "value", and empty strings
 */
function extractStringValue(content: string, key: string): string {
  // Match patterns like: 'key' => 'value' OR "key" => "value"
  const patterns = [
    new RegExp(`['"]${key}['"]\\s*=>\\s*'([^']*)'`, 'i'),
    new RegExp(`['"]${key}['"]\\s*=>\\s*"([^"]*)"`, 'i'),
  ];

  for (const pattern of patterns) {
    const match = content.match(pattern);
    if (match) {
      return match[1];
    }
  }
  return '';
}

/**
 * Parse a single $db['GroupName'] = array(...) block
 */
function parseDbBlock(groupName: string, blockContent: string): PHPDatabaseConfig | null {
  try {
    return {
      groupName,
      hostname: extractStringValue(blockContent, 'hostname'),
      port: extractStringValue(blockContent, 'port') || '1433',
      username: extractStringValue(blockContent, 'username'),
      password: extractStringValue(blockContent, 'password'),
      database: extractStringValue(blockContent, 'database'),
      dbdriver: extractStringValue(blockContent, 'dbdriver'),
      isActive: false, // Will be set later
    };
  } catch (error) {
    console.error(`Failed to parse db block for ${groupName}:`, error);
    return null;
  }
}

/**
 * Parse a PHP database.php config file
 */
export function parsePHPDatabaseConfig(filePath: string): ParseResult | null {
  try {
    const content = fs.readFileSync(filePath, 'utf-8');

    // Extract $active_group
    const activeGroupMatch = content.match(/\$active_group\s*=\s*['"]([^'"]+)['"]/);
    const activeGroup = activeGroupMatch ? activeGroupMatch[1] : '';

    // Find all $db['GroupName'] = array(...) blocks
    const configs: PHPDatabaseConfig[] = [];

    // Match $db['GroupName'] = array( ... );
    const blockPattern = /\$db\[['"]([^'"]+)['"]\]\s*=\s*array\s*\(([\s\S]*?)\);/g;
    let match;

    while ((match = blockPattern.exec(content)) !== null) {
      const groupName = match[1];
      const blockContent = match[2];

      const config = parseDbBlock(groupName, blockContent);
      if (config) {
        config.isActive = groupName === activeGroup;
        configs.push(config);
      }
    }

    return {
      filePath,
      activeGroup,
      configs,
    };
  } catch (error) {
    console.error(`Failed to parse PHP config file ${filePath}:`, error);
    return null;
  }
}

/**
 * Search for database.php files in a workspace
 */
export async function findDatabaseConfigs(workspacePath: string): Promise<string[]> {
  const patterns = [
    '**/config/database.php',
    '**/application/config/database.php',
    '**/public/production/*/config/database.php',
    '**/app/config/database.php',
  ];

  const results: string[] = [];

  for (const pattern of patterns) {
    try {
      const matches = await glob(pattern, {
        cwd: workspacePath,
        absolute: true,
        ignore: ['**/node_modules/**', '**/vendor/**'],
      });
      results.push(...matches);
    } catch (error) {
      // Pattern didn't match, continue
    }
  }

  // Remove duplicates
  return [...new Set(results)];
}

/**
 * Find and parse all database configs in a workspace
 */
export async function detectDatabaseConfigs(workspacePath: string): Promise<ParseResult[]> {
  const configFiles = await findDatabaseConfigs(workspacePath);
  const results: ParseResult[] = [];

  for (const filePath of configFiles) {
    const parsed = parsePHPDatabaseConfig(filePath);
    if (parsed && parsed.configs.length > 0) {
      results.push(parsed);
    }
  }

  return results;
}

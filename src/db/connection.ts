/**
 * Server Manager
 * Manages multiple SQL Server connections from servers.json
 */

import sql from 'mssql';
import { readFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
const DEFAULT_CONNECTION_TIMEOUT_MS = 10_000;
const DEFAULT_POOL_MAX = 3;
const DEFAULT_LOCK_TIMEOUT_MS = 1_000;
const DEFAULT_QUERY_GOVERNOR_COST_LIMIT = 30;

interface ServerConfig {
  alias: string;
  description?: string;
  server: string;
  default_database: string;
  user?: string;
  password?: string;
  allow_write?: boolean;
  request_timeout_ms?: number;
  connection_timeout_ms?: number;
  lock_timeout_ms?: number;
  query_governor_cost_limit?: number;
  read_uncommitted?: boolean;
  options?: {
    trustServerCertificate?: boolean;
    encrypt?: boolean;
    trustedConnection?: boolean;
  };
  database_permissions?: {
    [databaseName: string]: {
      allow_write: boolean;
    };
  };
}

interface ServersFile {
  servers: ServerConfig[];
}

let pool: sql.ConnectionPool | null = null;
let currentServer: ServerConfig | null = null;
let currentDatabase = '';
let serversConfig: ServersFile | null = null;

/**
 * Load servers configuration from file
 */
function loadServersConfig(): ServersFile {
  if (serversConfig) {
    return serversConfig;
  }

  const possiblePaths = [
    join(__dirname, '..', '..', 'servers.json'),
    join(__dirname, '..', 'servers.json'),
    join(process.cwd(), 'servers.json'),
  ];

  for (const configPath of possiblePaths) {
    if (existsSync(configPath)) {
      const content = readFileSync(configPath, 'utf-8');
      serversConfig = JSON.parse(content) as ServersFile;
      return serversConfig;
    }
  }

  const connString = process.env.MSSQL_CONNECTION_STRING;
  if (connString) {
    serversConfig = {
      servers: [{
        alias: 'Default',
        description: 'From environment variable',
        server: extractFromConnString(connString, 'server') || 'localhost',
        default_database: extractFromConnString(connString, 'database') || 'master',
        user: extractFromConnString(connString, 'user'),
        password: extractFromConnString(connString, 'password'),
        options: {
          trustServerCertificate: true
        }
      }]
    };
    return serversConfig;
  }

  throw new Error('No servers.json found and MSSQL_CONNECTION_STRING not set');
}

function extractFromConnString(connString: string, key: string): string | undefined {
  const keyMap: Record<string, string[]> = {
    server: ['server', 'datasource'],
    database: ['database', 'initialcatalog'],
    user: ['userid', 'user', 'uid'],
    password: ['password', 'pwd']
  };

  const parts = connString.split(';');
  for (const part of parts) {
    const [k, ...valueParts] = part.split('=');
    const normalizedKey = k.trim().toLowerCase().replace(/\s+/g, '');
    if (keyMap[key]?.includes(normalizedKey)) {
      return valueParts.join('=').trim();
    }
  }

  return undefined;
}

function buildSqlConfig(serverConfig: ServerConfig, database: string): sql.config {
  const config: sql.config = {
    server: serverConfig.server,
    database,
    options: {
      encrypt: serverConfig.options?.encrypt || false,
      trustServerCertificate: serverConfig.options?.trustServerCertificate !== false,
      trustedConnection: serverConfig.options?.trustedConnection || false,
    },
    pool: {
      max: DEFAULT_POOL_MAX,
      min: 0,
      idleTimeoutMillis: 30000
    },
    requestTimeout: serverConfig.request_timeout_ms ?? DEFAULT_REQUEST_TIMEOUT_MS,
    connectionTimeout: serverConfig.connection_timeout_ms ?? DEFAULT_CONNECTION_TIMEOUT_MS
  };

  if (!serverConfig.options?.trustedConnection) {
    config.user = serverConfig.user;
    config.password = serverConfig.password;
  }

  return config;
}

function clampMs(value: number | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function getRequestTimeoutMs(): number {
  return clampMs(currentServer?.request_timeout_ms, DEFAULT_REQUEST_TIMEOUT_MS, 1_000, 60_000);
}

function getLockTimeoutMs(): number {
  return clampMs(currentServer?.lock_timeout_ms, DEFAULT_LOCK_TIMEOUT_MS, 0, 30_000);
}

function getQueryGovernorCostLimit(): number {
  const configured = currentServer?.query_governor_cost_limit;
  if (configured === undefined || !Number.isFinite(configured)) {
    return DEFAULT_QUERY_GOVERNOR_COST_LIMIT;
  }

  return Math.max(0, Math.min(300, Math.trunc(configured)));
}

function withSessionGuards(query: string): string {
  const isolationLevel = currentServer?.read_uncommitted === true
    ? 'READ UNCOMMITTED'
    : 'READ COMMITTED';

  return [
    `SET LOCK_TIMEOUT ${getLockTimeoutMs()};`,
    `SET QUERY_GOVERNOR_COST_LIMIT ${getQueryGovernorCostLimit()};`,
    'SET DEADLOCK_PRIORITY LOW;',
    `SET TRANSACTION ISOLATION LEVEL ${isolationLevel};`,
    query
  ].join('\n');
}

/**
 * Get list of all configured servers
 */
export function getServersList(): ServerConfig[] {
  const config = loadServersConfig();
  return config.servers;
}

/**
 * Get current active server info
 */
export function getCurrentServer(): {
  server: ServerConfig | null;
  database: string;
} {
  return {
    server: currentServer,
    database: currentDatabase
  };
}

/**
 * Connect to a server by alias
 */
export async function connectToServer(alias: string, database?: string): Promise<string> {
  const config = loadServersConfig();
  const serverConfig = config.servers.find(s => s.alias.toLowerCase() === alias.toLowerCase());

  if (!serverConfig) {
    const available = config.servers.map(s => s.alias).join(', ');
    throw new Error(`Server '${alias}' not found. Available: ${available}`);
  }

  if (pool) {
    await pool.close();
    pool = null;
  }

  let dbToUse = database || serverConfig.default_database;

  if (database && database.toLowerCase() !== 'master') {
    const masterConfig = buildSqlConfig(serverConfig, 'master');

    try {
      const tempPool = await sql.connect(masterConfig);
      const dbListRequest = tempPool.request();
      (dbListRequest as any).timeout = getRequestTimeoutMs();
      const dbListResult = await dbListRequest.query<{ name: string }>(`
        SET LOCK_TIMEOUT ${getLockTimeoutMs()};
        SELECT name FROM sys.databases WHERE state_desc = 'ONLINE'
      `);
      await tempPool.close();

      const dbNames = dbListResult.recordset.map(r => r.name);
      const exactMatch = dbNames.find(n => n.toLowerCase() === database.toLowerCase());

      if (exactMatch) {
        dbToUse = exactMatch;
      } else {
        const searchTerms = database
          .toLowerCase()
          .replace(/[_\s-]/g, ' ')
          .split(' ')
          .filter(t => t.length > 2);

        const fuzzyMatches = dbNames.filter(dbName => {
          const lowerName = dbName.toLowerCase();
          return searchTerms.every(term => lowerName.includes(term));
        });

        if (fuzzyMatches.length === 1) {
          dbToUse = fuzzyMatches[0];
          console.error(`Fuzzy matched '${database}' -> '${dbToUse}'`);
        } else if (fuzzyMatches.length > 1) {
          throw new Error(`Ambiguous database name '${database}'. Did you mean: ${fuzzyMatches.slice(0, 5).join(', ')}?`);
        } else {
          const suggestions = dbNames
            .filter(n => n.toLowerCase().includes(database.toLowerCase().substring(0, 4)))
            .slice(0, 5);
          throw new Error(`Database '${database}' not found on server '${alias}'. ` +
            (suggestions.length > 0 ? `Similar: ${suggestions.join(', ')}` : 'Use list_databases to see available databases.'));
        }
      }
    } catch (error) {
      if (error instanceof Error && (error.message.includes('not found') || error.message.includes('Ambiguous'))) {
        throw error;
      }

      console.error('Could not connect to master for fuzzy matching, trying database directly:', error);
    }
  }

  try {
    pool = await sql.connect(buildSqlConfig(serverConfig, dbToUse));
    currentServer = serverConfig;
    currentDatabase = dbToUse;

    pool.on('error', (err) => {
      console.error('SQL Pool Error:', err);
      pool = null;
    });

    return `Connected to ${serverConfig.alias} (${serverConfig.server}) -> ${dbToUse}`;
  } catch (error) {
    pool = null;
    currentServer = null;
    throw error;
  }
}

/**
 * Get or create database connection pool
 * Auto-connects to first server if not connected
 */
export async function getConnection(): Promise<sql.ConnectionPool> {
  if (pool && pool.connected) {
    return pool;
  }

  const config = loadServersConfig();
  if (config.servers.length > 0) {
    await connectToServer(config.servers[0].alias);
    if (pool) {
      return pool;
    }
  }

  throw new Error('No servers configured');
}

/**
 * Execute a SQL query
 */
export async function executeQuery<T = Record<string, unknown>>(query: string): Promise<sql.IResult<T>> {
  const conn = await getConnection();
  const request = conn.request();
  (request as any).timeout = getRequestTimeoutMs();
  return request.query<T>(withSessionGuards(query));
}

/**
 * Close the database connection pool
 */
export async function closeConnection(): Promise<void> {
  if (pool) {
    await pool.close();
    pool = null;
  }
}

/**
 * Get current database name
 */
export async function getCurrentDatabase(): Promise<string> {
  const result = await executeQuery<{ name: string }>('SELECT DB_NAME() as name');
  return result.recordset[0]?.name || 'unknown';
}

/**
 * Switch to a different database on the current server
 */
export async function switchDatabase(databaseName: string): Promise<string> {
  if (!currentServer) {
    throw new Error('Not connected to any server. Use switch_server first.');
  }

  await connectToServer(currentServer.alias, databaseName);
  return `Switched to database: ${databaseName}`;
}

/**
 * List all databases on current server
 */
export async function listAllDatabases(): Promise<Array<{
  name: string;
  state: string;
  sizeGB: number;
  isSystem: boolean;
}>> {
  const query = `
    SELECT
      d.name,
      d.state_desc as state,
      CAST(SUM(mf.size) * 8.0 / 1024 / 1024 AS DECIMAL(10,2)) as sizeGB,
      CASE WHEN d.name IN ('master', 'tempdb', 'model', 'msdb') THEN 1 ELSE 0 END as isSystem
    FROM sys.databases d
    LEFT JOIN sys.master_files mf ON d.database_id = mf.database_id
    GROUP BY d.name, d.state_desc
    ORDER BY d.name
  `;
  const result = await executeQuery<{
    name: string;
    state: string;
    sizeGB: number;
    isSystem: number;
  }>(query);

  return result.recordset.map(row => ({
    name: row.name,
    state: row.state,
    sizeGB: row.sizeGB,
    isSystem: row.isSystem === 1
  }));
}

/**
 * Get the active database name (cached value)
 */
export function getActiveDatabase(): string {
  return currentDatabase;
}

/**
 * Check if write operations are allowed for a specific database
 */
export function isWriteAllowed(databaseName?: string): boolean {
  if (!currentServer) {
    return false;
  }

  if (process.env.MSSQL_MCP_ENABLE_WRITES !== 'true') {
    return false;
  }

  const targetDb = databaseName || currentDatabase;

  if (currentServer.database_permissions?.[targetDb]) {
    return currentServer.database_permissions[targetDb].allow_write;
  }

  return currentServer.allow_write === true;
}

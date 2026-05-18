# MCP SQL Server

Production-conscious Model Context Protocol (MCP) server for exploring and querying Microsoft SQL Server from AI agents.

This project is designed for database inspection, schema discovery, and small bounded read queries. It includes multiple guardrails so an AI agent is less likely to generate expensive or dangerous SQL against production systems.

## Highlights

- SQL Server MCP tools for schema exploration, metadata search, sample rows, indexes, relationships, ERD generation, and guarded query execution.
- Read-only by default.
- Automatic `TOP 100` limit for plain `SELECT` queries.
- Production safety validator that rejects common expensive or unsafe SQL patterns.
- Session guardrails: lock timeout, query governor cost limit, deadlock priority, request timeout, and small connection pool.
- Local-only query validation/explanation tools that do not compile or execute SQL on the server.
- Sanitized example config. Real credentials must stay in local `servers.json` or environment variables and must not be committed.

## Safety Model

The MCP server applies layered protection:

1. **Config-level protection**
   - `allow_write` defaults to false.
   - Write mode also requires the environment variable `MSSQL_MCP_ENABLE_WRITES=true`.
   - Administrative SQL remains blocked even if writes are enabled.

2. **SQL validator protection**
   - Allows one statement at a time.
   - Allows only `SELECT`/CTE queries by default.
   - Blocks dangerous keywords and unsafe query shapes.

3. **Execution session protection**
   - `SET LOCK_TIMEOUT` prevents waiting indefinitely on locks.
   - `SET QUERY_GOVERNOR_COST_LIMIT` rejects high estimated-cost queries.
   - `SET DEADLOCK_PRIORITY LOW` makes MCP sessions the preferred deadlock victim.
   - Request timeout and connection timeout are enforced through the SQL client.
   - Pool size is kept intentionally small.

4. **Tool-level protection**
   - Pagination is capped.
   - Counts are disabled by default.
   - Random sampling through `ORDER BY NEWID()` is not used.
   - Metadata inputs are parsed as simple identifiers.

## Blocked Query Patterns

The validator rejects patterns that commonly cause production issues:

- DDL/admin/escape commands: `DROP`, `TRUNCATE`, `ALTER`, `CREATE`, `EXEC`, `KILL`, `DBCC`, `USE`, `WAITFOR`, `OPENROWSET`, `OPENQUERY`, `sp_`, `xp_`.
- Writes unless explicitly enabled: `INSERT`, `UPDATE`, `DELETE`, `MERGE`.
- DML after CTEs.
- `UPDATE`, `DELETE`, or `MERGE` without `WHERE`.
- `INSERT ... SELECT`.
- Multiple SQL statements.
- `SELECT INTO` and temp-object writes.
- `TOP` or `FETCH` above 100 rows.
- `OFFSET` above 2000 rows.
- `JOIN ... ON ... OR ...`.
- `CROSS JOIN`.
- `COUNT(DISTINCT ...)` over joins.
- Aggregates or `GROUP BY` on application tables without `WHERE`.
- Aggregate joins against `_ANTROL` databases.
- `CONVERT(date, column)` or `CAST(column AS date)` in `WHERE`.
- Functions on columns in `WHERE`, such as `LOWER`, `UPPER`, `ISNULL`, `COALESCE`.
- Optional-filter scans such as `column = value OR value IS NULL`.
- Leading wildcard `LIKE '%term%'` across joined application tables.
- Query hints via `OPTION(...)`.
- Table hints such as `NOLOCK`, `UPDLOCK`, `TABLOCKX`, `INDEX(...)`, `FORCESEEK`.
- `ORDER BY NEWID()`.
- `FOR XML` / `FOR JSON`.
- Server-level DMVs/catalogs through `execute_query`, such as `sys.dm_*`.

These guards do not replace proper SQL Server permissions. Use a dedicated least-privilege login for production.

## Tools

### Query Tools

- `execute_query`
  - Runs a guarded query.
  - Read-only by default.
  - Adds `TOP 100` when missing.
  - Rejects unsafe patterns before execution.

- `validate_query`
  - Runs local safety validation only.
  - Does not connect to SQL Server.
  - Does not validate table or column existence.

- `explain_query`
  - Performs local safety/performance analysis.
  - Does not use `SHOWPLAN` or compile the query on SQL Server.

- `explain_query_visual`
  - Creates a local Mermaid structure sketch.
  - Does not inspect SQL Server execution plans.

- `paginated_query`
  - Requires `ORDER BY`.
  - Page size capped at 100.
  - Page number capped at 20.
  - `count_total` defaults to false.

- `batch_query`
  - Executes a small batch of guarded SELECT queries.
  - Maximum 5 queries per batch.

- `export_data`
  - Executes a guarded query and formats bounded results as CSV, JSON, Markdown, HTML, or Excel XML.

### Schema and Metadata Tools

- `list_servers`
- `switch_server`
- `list_databases`
- `use_database`
- `list_tables`
- `describe_table`
- `search_metadata`
- `get_sample_data`
- `get_relationships`
- `get_indexes`
- `get_view_definition`
- `get_stored_procedures`
- `get_functions`
- `get_triggers`
- `get_table_statistics`
- `generate_erd`
- `generate_dependency_graph`
- `get_system_info`
- `health_check`
- `query_history`
- `detect_database`

## Requirements

- Node.js 18 or newer.
- SQL Server reachable from the machine running the MCP server.
- A dedicated SQL Server user with least privilege.

Recommended SQL Server permission pattern:

- Create a dedicated login/user for this MCP server.
- Grant `SELECT` only on approved schemas, tables, or views.
- Avoid `db_owner`, `db_datawriter`, `db_ddladmin`, `securityadmin`, `sysadmin`, `VIEW SERVER STATE`, `ALTER`, and `CONTROL`.
- Prefer curated reporting views or a read replica for production.
- Consider SQL Server Resource Governor for MCP login blast-radius limits.

## Installation

```bash
npm install
npm run build
```

The built MCP entry point is:

```text
dist/index.js
```

## Configuration

### Option 1: `servers.json`

Copy the example file:

```bash
copy servers.example.json servers.json
```

Edit `servers.json` locally and put your real SQL Server details there.

Important:

- `servers.json` is intentionally ignored by git.
- Never commit real server names, users, passwords, or production config.
- Keep `allow_write` false for production.

Example server config:

```json
{
  "servers": [
    {
      "alias": "Reporting",
      "description": "Read-only reporting database",
      "server": "sql-reporting.example.local",
      "default_database": "ReportingDb",
      "user": "mcp_readonly",
      "password": "CHANGE_ME",
      "allow_write": false,
      "request_timeout_ms": 15000,
      "connection_timeout_ms": 10000,
      "lock_timeout_ms": 1000,
      "query_governor_cost_limit": 30,
      "read_uncommitted": false,
      "options": {
        "encrypt": true,
        "trustServerCertificate": false
      }
    }
  ]
}
```

### Option 2: Environment Variable

You can also set:

```bash
MSSQL_CONNECTION_STRING="Server=localhost;Database=YourDB;User Id=readonly_user;Password=CHANGE_ME;TrustServerCertificate=true"
```

For Windows Authentication:

```bash
MSSQL_CONNECTION_STRING="Server=localhost;Database=YourDB;Trusted_Connection=true;TrustServerCertificate=true"
```

## MCP Client Setup

Example MCP config:

```json
{
  "mcpServers": {
    "sql-server": {
      "command": "node",
      "args": ["C:/path/to/mcp-sql-server/dist/index.js"],
      "env": {
        "MSSQL_MCP_ENABLE_WRITES": "false"
      }
    }
  }
}
```

After editing source code, rebuild:

```bash
npm run build
```

Then restart your MCP client.

## Write Mode

Write mode is intentionally hard to enable.

To allow guarded DML:

1. Set `allow_write: true` for the target server/database in `servers.json`.
2. Set the environment variable:

```bash
MSSQL_MCP_ENABLE_WRITES=true
```

Even then, the MCP still blocks:

- DDL/admin commands.
- `EXEC`.
- `KILL`, `DBCC`, `BACKUP`, `RESTORE`.
- `INSERT ... SELECT`.
- DML after CTEs.
- `UPDATE`, `DELETE`, `MERGE` without `WHERE`.

For production, keep write mode disabled and use reviewed migration scripts outside MCP.

## Production Recommendations

Use these in addition to the code-level guardrails:

- Use a dedicated read-only SQL login.
- Prefer object-level `GRANT SELECT` over broad roles when possible.
- Use reporting views or read replicas for AI exploration.
- Set Resource Governor limits for the MCP login when available.
- Rotate credentials if they were ever stored in plaintext or shared.
- Log MCP usage and review slow/rejected queries.
- Keep `servers.json`, `.env`, and local config files outside git.

## Development

Build:

```bash
npm run build
```

Run:

```bash
npm start
```

Run TypeScript watch:

```bash
npm run dev
```

## Repository Hygiene

This repository intentionally includes only the MCP source code and documentation.

Ignored files include:

- `servers.json`
- `.env`
- local YAML config
- logs
- `node_modules`
- `dist`
- binary installers
- side projects in the original workspace folder

## Troubleshooting

### `No servers.json found and MSSQL_CONNECTION_STRING not set`

Create a local `servers.json` from `servers.example.json`, or set `MSSQL_CONNECTION_STRING`.

### Query rejected by production safety guard

Rewrite the query to be more selective:

- Add an indexed key or date range in `WHERE`.
- Use `TOP 100` or lower.
- Avoid functions on columns in `WHERE`.
- Split `JOIN ... OR ...` into separate bounded queries.
- Avoid random sorts, hints, and full-table aggregates.

### Query timed out

The MCP is intentionally conservative. Add narrower predicates or query a reporting database.

## License

MIT

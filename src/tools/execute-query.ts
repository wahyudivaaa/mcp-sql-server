/**
 * execute_query tool
 * Executes SELECT queries with safety validation
 */

import {
  executeQuery as dbExecuteQuery,
  isWriteAllowed,
} from "../db/connection.js";
import { validateQuery, formatSqlError } from "../utils/query-validator.js";
import { formatQueryResults } from "../utils/formatters.js";

export const executeQueryDefinition = {
  name: "execute_query",
  description:
    "Execute a guarded SELECT query against SQL Server. Production safety limits are enforced: read-only by default, TOP 100 auto-limit, risky patterns rejected, and writes require explicit server config plus MSSQL_MCP_ENABLE_WRITES=true.",
  inputSchema: {
    type: "object" as const,
    properties: {
      query: {
        type: "string",
        description: "The SQL query to execute.",
      },
    },
    required: ["query"],
  },
};

export async function executeQueryTool(args: {
  query: string;
}): Promise<string> {
  try {
    // Check if current server allows write operations for the active database
    const allowWrite = isWriteAllowed();

    // Validate query for safety
    const validation = validateQuery(args.query, allowWrite);

    if (!validation.isValid) {
      return `Query rejected: ${validation.error}`;
    }

    // Execute the (possibly modified) query
    const queryToRun = validation.modifiedQuery || args.query;

    const result = await dbExecuteQuery(queryToRun);

    // Handle non-SELECT queries (INSERT, UPDATE, DELETE, DROP, etc.)
    if (!result.recordset || result.recordset.length === 0) {
      const affectedRows = result.rowsAffected
        ? result.rowsAffected.reduce((a: number, b: number) => a + b, 0)
        : 0;
      if (affectedRows > 0) {
        return `Query executed successfully. Rows affected: ${affectedRows}`;
      }
      return "Query executed successfully.";
    }

    // Get column names
    const columns = Object.keys(result.recordset[0]);

    // Format and return results
    return formatQueryResults(
      columns,
      result.recordset as Record<string, unknown>[],
      result.rowsAffected?.[0] || result.recordset.length,
    );
  } catch (error) {
    return `Query execution failed: ${formatSqlError(error)}`;
  }
}

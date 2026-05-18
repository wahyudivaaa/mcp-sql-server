#!/usr/bin/env node
/**
 * SQL Server MCP Server
 *
 * A Model Context Protocol server that enables AI agents to explore
 * and query SQL Server databases in a safe, read-only manner.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

import { closeConnection } from './db/connection.js';
import {
  listTablesDefinition,
  listTables,
  describeTableDefinition,
  describeTable,
  executeQueryDefinition,
  executeQueryTool,
  searchMetadataDefinition,
  searchMetadata,
  getSystemInfoDefinition,
  getSystemInfo,
  getRelationshipsDefinition,
  getRelationships,
  listDatabasesDefinition,
  listDatabases,
  useDatabaseDefinition,
  useDatabase,
  getSampleDataDefinition,
  getSampleData,
  validateQueryDefinition,
  validateQueryTool,
  getStoredProceduresDefinition,
  getStoredProcedures,
  getIndexesDefinition,
  getIndexes,
  getViewsDefinitionDefinition,
  getViewDefinition,
  getTriggersDefinition,
  getTriggers,
  getTableStatisticsDefinition,
  getTableStatistics,
  explainQueryDefinition,
  explainQuery,
  getFunctionsDefinition,
  getFunctions,
  listServersDefinition,
  listServers,
  switchServerDefinition,
  switchServer,
  generateErdDefinition,
  generateErd,
  generateDependencyGraphDefinition,
  generateDependencyGraph,
  explainQueryVisualDefinition,
  explainQueryVisual,
  // Core function tools
  healthCheckDefinition,
  healthCheck,
  queryHistoryDefinition,
  queryHistoryTool,
  exportDataDefinition,
  exportDataTool,
  paginatedQueryDefinition,
  paginatedQuery,
  batchQueryDefinition,
  batchQuery,
  detectDatabaseDefinition,
  detectDatabase,
} from './tools/index.js';

// Create MCP server instance
const server = new Server(
  {
    name: 'mssql-mcp-server',
    version: '2.0.0',
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// All available tools
const TOOLS = [
  listTablesDefinition,
  describeTableDefinition,
  executeQueryDefinition,
  searchMetadataDefinition,
  getSystemInfoDefinition,
  getRelationshipsDefinition,
  listDatabasesDefinition,
  useDatabaseDefinition,
  getSampleDataDefinition,
  validateQueryDefinition,
  getStoredProceduresDefinition,
  getIndexesDefinition,
  getViewsDefinitionDefinition,
  getTriggersDefinition,
  getTableStatisticsDefinition,
  explainQueryDefinition,
  getFunctionsDefinition,
  listServersDefinition,
  switchServerDefinition,
  generateErdDefinition,
  generateDependencyGraphDefinition,
  explainQueryVisualDefinition,
  // Core function tools
  healthCheckDefinition,
  queryHistoryDefinition,
  exportDataDefinition,
  paginatedQueryDefinition,
  batchQueryDefinition,
  detectDatabaseDefinition,
];


// Handler: List available tools
server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: TOOLS,
  };
});

// Handler: Execute tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    let result: string;

    switch (name) {
      case 'list_tables':
        result = await listTables(args as { include_views?: boolean; schema?: string });
        break;

      case 'describe_table':
        result = await describeTable(args as { table_name: string });
        break;

      case 'execute_query':
        result = await executeQueryTool(args as { query: string });
        break;

      case 'search_metadata':
        result = await searchMetadata(args as {
          keyword: string;
          search_type?: 'all' | 'tables' | 'columns'
        });
        break;

      case 'get_system_info':
        result = await getSystemInfo();
        break;

      case 'get_relationships':
        result = await getRelationships(args as { table_name?: string });
        break;

      case 'list_databases':
        result = await listDatabases(args as { include_system?: boolean });
        break;

      case 'use_database':
        result = await useDatabase(args as { database_name: string });
        break;

      case 'get_sample_data':
        result = await getSampleData(args as {
          table_name: string;
          columns?: string;
          row_count?: number
        });
        break;

      case 'validate_query':
        result = await validateQueryTool(args as { query: string });
        break;

      case 'get_stored_procedures':
        result = await getStoredProcedures(args as {
          name_filter?: string;
          include_params?: boolean
        });
        break;

      case 'get_indexes':
        result = await getIndexes(args as { table_name: string });
        break;

      case 'get_view_definition':
        result = await getViewDefinition(args as { view_name: string });
        break;

      case 'get_triggers':
        result = await getTriggers(args as { table_name?: string });
        break;

      case 'get_table_statistics':
        result = await getTableStatistics(args as {
          table_name?: string;
          order_by?: 'size' | 'rows' | 'name'
        });
        break;

      case 'explain_query':
        result = await explainQuery(args as { query: string });
        break;

      case 'get_functions':
        result = await getFunctions(args as {
          name_filter?: string;
          function_type?: 'all' | 'scalar' | 'table';
          include_params?: boolean
        });
        break;

      case 'list_servers':
        result = await listServers();
        break;

      case 'switch_server':
        result = await switchServer(args as { alias: string; database?: string });
        break;

      case 'generate_erd':
        result = await generateErd(args as { schema?: string; tables?: string; include_columns?: boolean; max_tables?: number });
        break;

      case 'generate_dependency_graph':
        result = await generateDependencyGraph(args as { schema?: string; max_tables?: number; include_orphans?: boolean });
        break;

      case 'explain_query_visual':
        result = await explainQueryVisual(args as { query: string });
        break;

      // Core function tools
      case 'health_check':
        result = await healthCheck(args as { verbose?: boolean });
        break;

      case 'query_history':
        result = await queryHistoryTool(args as {
          action?: string;
          limit?: number;
          status_filter?: string;
          server_filter?: string;
          database_filter?: string;
        });
        break;

      case 'export_data':
        result = await exportDataTool(args as {
          query: string;
          format?: string;
          include_headers?: boolean
        });
        break;

      case 'paginated_query':
        result = await paginatedQuery(args as {
          query: string;
          page?: number;
          page_size?: number;
          count_total?: boolean
        });
        break;

      case 'batch_query':
        result = await batchQuery(args as {
          queries: Array<{ name?: string; query: string }>;
          stop_on_error?: boolean
        });
        break;

      case 'detect_database':
        result = await detectDatabase(args as {
          workspace_path: string;
          auto_connect?: boolean;
          prefer_group?: string
        });
        break;

      default:
        return {
          content: [
            {
              type: 'text',
              text: `Unknown tool: ${name}`,
            },
          ],
          isError: true,
        };
    }

    return {
      content: [
        {
          type: 'text',
          text: result,
        },
      ],
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error occurred';
    return {
      content: [
        {
          type: 'text',
          text: `Error executing ${name}: ${message}`,
        },
      ],
      isError: true,
    };
  }
});

// Graceful shutdown
async function shutdown() {
  await closeConnection();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// Main entry point
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);

  // Log to stderr (not stdout, as that's used for MCP communication)
  console.error('SQL Server MCP Server started');
}

main().catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});

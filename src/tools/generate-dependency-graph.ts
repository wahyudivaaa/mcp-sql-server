/**
 * generate-dependency-graph tool
 * Generate a directed graph of table dependencies based on foreign keys
 */

import { executeQuery } from '../db/connection.js';
import { formatSqlError } from '../utils/query-validator.js';
import { assertSimpleIdentifier, clampInt, quoteLiteral } from '../utils/sql-safety.js';

interface RelationshipRow {
  FROM_TABLE: string;
  TO_TABLE: string;
  FK_COUNT: number;
}

interface TableStats {
  TABLE_NAME: string;
  REFERENCES_COUNT: number;  // How many tables this table references
  REFERENCED_BY_COUNT: number;  // How many tables reference this table
}

export const generateDependencyGraphDefinition = {
  name: 'generate_dependency_graph',
  description: 'Generate a directed dependency graph showing how tables are related through foreign keys. Identifies hub tables (heavily referenced) and orphan tables (no relationships).',
  inputSchema: {
    type: 'object' as const,
    properties: {
      schema: {
        type: 'string',
        description: 'Filter by specific schema (e.g., "dbo"). Default: all schemas.'
      },
      max_tables: {
        type: 'number',
        description: 'Maximum number of tables to include. Default: 50'
      },
      include_orphans: {
        type: 'boolean',
        description: 'Include tables with no relationships. Default: false'
      }
    },
    required: []
  }
};

export async function generateDependencyGraph(args: {
  schema?: string;
  max_tables?: number;
  include_orphans?: boolean;
}): Promise<string> {
  try {
    const maxTables = clampInt(args.max_tables, 1, 30, 15);
    const includeOrphans = args.include_orphans || false;

    // Build schema filter
    let schemaFilter = '';
    if (args.schema) {
      schemaFilter = `AND s.name = ${quoteLiteral(assertSimpleIdentifier(args.schema, 'schema'))}`;
    }

    // Query 1: Get all relationships with count
    const relationshipsQuery = `
      SELECT
        OBJECT_NAME(fk.parent_object_id) as FROM_TABLE,
        OBJECT_NAME(fkc.referenced_object_id) as TO_TABLE,
        COUNT(*) as FK_COUNT
      FROM sys.foreign_keys fk
      JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
      JOIN sys.tables t ON fk.parent_object_id = t.object_id
      JOIN sys.schemas s ON t.schema_id = s.schema_id
      WHERE 1=1 ${schemaFilter}
      GROUP BY OBJECT_NAME(fk.parent_object_id), OBJECT_NAME(fkc.referenced_object_id)
      ORDER BY FK_COUNT DESC
    `;

    const relationships = await executeQuery<RelationshipRow>(relationshipsQuery);

    // Query 2: Get table statistics (references count)
    const statsQuery = `
      WITH TableRefs AS (
        SELECT
          OBJECT_NAME(fk.parent_object_id) as TABLE_NAME,
          1 as REFERENCES_COUNT,
          0 as REFERENCED_BY_COUNT
        FROM sys.foreign_keys fk
        JOIN sys.tables t ON fk.parent_object_id = t.object_id
        JOIN sys.schemas s ON t.schema_id = s.schema_id
        WHERE 1=1 ${schemaFilter}

        UNION ALL

        SELECT
          OBJECT_NAME(fkc.referenced_object_id) as TABLE_NAME,
          0 as REFERENCES_COUNT,
          1 as REFERENCED_BY_COUNT
        FROM sys.foreign_keys fk
        JOIN sys.foreign_key_columns fkc ON fk.object_id = fkc.constraint_object_id
        JOIN sys.tables t ON fkc.referenced_object_id = t.object_id
        JOIN sys.schemas s ON t.schema_id = s.schema_id
        WHERE 1=1 ${schemaFilter}
      )
      SELECT
        TABLE_NAME,
        SUM(REFERENCES_COUNT) as REFERENCES_COUNT,
        SUM(REFERENCED_BY_COUNT) as REFERENCED_BY_COUNT
      FROM TableRefs
      GROUP BY TABLE_NAME
      ORDER BY REFERENCED_BY_COUNT DESC, REFERENCES_COUNT DESC
    `;

    const stats = await executeQuery<TableStats>(statsQuery);

    if (relationships.recordset.length === 0) {
      return 'No foreign key relationships found in the database.';
    }

    // Build table importance map
    const tableStats = new Map<string, TableStats>();
    for (const row of stats.recordset) {
      tableStats.set(row.TABLE_NAME, row);
    }

    // Get top tables by importance
    const importantTables = new Set<string>();
    const sortedTables = [...tableStats.entries()]
      .sort((a, b) => (b[1].REFERENCED_BY_COUNT + b[1].REFERENCES_COUNT) - (a[1].REFERENCED_BY_COUNT + a[1].REFERENCES_COUNT))
      .slice(0, maxTables);

    for (const [name] of sortedTables) {
      importantTables.add(name);
    }

    // Build Mermaid graph
    const lines: string[] = [];
    lines.push('graph TD');

    // Add node styles based on importance
    const hubTables: string[] = [];
    const leafTables: string[] = [];

    for (const [name, stat] of tableStats) {
      if (!importantTables.has(name)) continue;

      const safeName = name.replace(/[^a-zA-Z0-9_]/g, '_');

      if (stat.REFERENCED_BY_COUNT >= 5) {
        hubTables.push(safeName);
        lines.push(`    ${safeName}[["${name}<br/>ðŸ”— ${stat.REFERENCED_BY_COUNT} refs"]]`);
      } else if (stat.REFERENCES_COUNT > 0 && stat.REFERENCED_BY_COUNT === 0) {
        leafTables.push(safeName);
        lines.push(`    ${safeName}["${name}<br/>ðŸ“„ leaf"]`);
      } else {
        lines.push(`    ${safeName}["${name}"]`);
      }
    }

    // Add relationships
    const addedEdges = new Set<string>();
    for (const rel of relationships.recordset) {
      if (!importantTables.has(rel.FROM_TABLE) || !importantTables.has(rel.TO_TABLE)) {
        continue;
      }

      const from = rel.FROM_TABLE.replace(/[^a-zA-Z0-9_]/g, '_');
      const to = rel.TO_TABLE.replace(/[^a-zA-Z0-9_]/g, '_');
      const edgeKey = `${from}-${to}`;

      if (addedEdges.has(edgeKey) || from === to) continue;
      addedEdges.add(edgeKey);

      lines.push(`    ${from} --> ${to}`);
    }

    // Add styling
    if (hubTables.length > 0) {
      lines.push(`    classDef hub fill:#4f46e5,stroke:#312e81,color:#fff`);
      lines.push(`    class ${hubTables.join(',')} hub`);
    }
    if (leafTables.length > 0) {
      lines.push(`    classDef leaf fill:#059669,stroke:#064e3b,color:#fff`);
      lines.push(`    class ${leafTables.join(',')} leaf`);
    }

    // Add summary
    lines.push('');
    lines.push(`%% Dependency Graph Summary`);
    lines.push(`%% Tables shown: ${importantTables.size}`);
    lines.push(`%% Relationships: ${addedEdges.size}`);
    lines.push(`%% Hub tables (5+ refs): ${hubTables.length}`);
    lines.push(`%% Leaf tables: ${leafTables.length}`);

    return lines.join('\n');
  } catch (error) {
    return `Error generating dependency graph: ${formatSqlError(error)}`;
  }
}

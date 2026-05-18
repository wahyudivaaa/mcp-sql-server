/**
 * explain-query-visual tool
 * Builds a local Mermaid sketch of query structure without contacting SQL Server.
 */

import { validateQuery } from '../utils/query-validator.js';

export const explainQueryVisualDefinition = {
  name: 'explain_query_visual',
  description: 'Create a local Mermaid flowchart from query structure. Does not compile, execute, or inspect plans on SQL Server.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      query: {
        type: 'string',
        description: 'The SELECT query to analyze locally'
      }
    },
    required: ['query']
  }
};

function extractTables(query: string): string[] {
  const tables = new Set<string>();
  const regex = /\b(?:FROM|JOIN)\s+(\[?[A-Za-z_][A-Za-z0-9_@$#]*\]?(?:\.\[?[A-Za-z_][A-Za-z0-9_@$#]*\]?)?)/gi;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(query)) !== null) {
    tables.add(match[1].replace(/[\[\]]/g, ''));
  }

  return [...tables].slice(0, 12);
}

function safeNodeName(name: string, index: number): string {
  const safe = name.replace(/[^A-Za-z0-9_]/g, '_');
  return safe ? `${safe}_${index}` : `table_${index}`;
}

export async function explainQueryVisual(args: {
  query: string;
}): Promise<string> {
  const validation = validateQuery(args.query);
  if (!validation.isValid) {
    return `Query rejected: ${validation.error}\n\nNo SQL was sent to the database.`;
  }

  const tables = extractTables(args.query);
  const lines: string[] = ['graph TD'];
  lines.push('    Q["SELECT result"]');

  if (tables.length === 0) {
    lines.push('    A["Local query analysis"] --> Q');
  } else {
    tables.forEach((table, index) => {
      const id = safeNodeName(table, index);
      lines.push(`    ${id}["${table}"] --> Q`);
    });
  }

  if (/\bJOIN\b/i.test(args.query)) {
    lines.push('    J["JOIN predicates must stay selective"] --> Q');
  }
  if (/\bORDER\s+BY\b/i.test(args.query)) {
    lines.push('    O["ORDER BY / pagination"] --> Q');
  }

  lines.push('');
  lines.push('%% Local-only analysis. No SQL was sent to the database.');
  lines.push('%% This is a structure sketch, not a SQL Server execution plan.');

  return lines.join('\n');
}

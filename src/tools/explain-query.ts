/**
 * explain_query tool
 * Performs local safety/performance analysis without compiling the query on SQL Server.
 */

import { validateQuery } from '../utils/query-validator.js';

export const explainQueryDefinition = {
  name: 'explain_query',
  description: 'Analyze a SELECT query locally for production-safety risks. Does not send SET SHOWPLAN or compile the query on SQL Server.',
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

export async function explainQuery(args: {
  query: string;
}): Promise<string> {
  const validation = validateQuery(args.query);
  if (!validation.isValid) {
    return `Query rejected: ${validation.error}\n\nNo SQL was sent to the database.`;
  }

  const normalized = args.query.replace(/\s+/g, ' ').trim().toUpperCase();
  const hints: string[] = [];

  if (/\bJOIN\b/.test(normalized)) {
    hints.push('JOIN detected: keep predicates on indexed keys and avoid broad date/name joins.');
  }
  if (/\bORDER\s+BY\b/.test(normalized) && !/\bTOP\b|\bOFFSET\b/.test(normalized)) {
    hints.push('ORDER BY without a row limit can require a large sort. Keep TOP/OFFSET limits narrow.');
  }
  if (/\bSELECT\s+\*/.test(normalized)) {
    hints.push('SELECT * detected: prefer named columns to reduce network and formatting cost.');
  }
  if (/\bLIKE\s+N?'[^%][^']*%'/i.test(args.query)) {
    hints.push('Suffix wildcard LIKE can still scan large ranges. Prefer exact keys, prefixes, or full-text search for contains queries.');
  }
  if (/\bOFFSET\b/.test(normalized)) {
    hints.push('OFFSET pagination gets more expensive on deeper pages. Prefer keyset pagination for large tables.');
  }

  const lines: string[] = [];
  lines.push('Local Query Analysis');
  lines.push('='.repeat(50));
  lines.push('');
  lines.push('Safety check passed.');
  lines.push('No SQL was sent to the database.');

  if (validation.modifiedQuery && validation.modifiedQuery !== args.query) {
    lines.push('');
    lines.push('Execution note: execute_query will auto-apply TOP 100.');
  }

  if (hints.length > 0) {
    lines.push('');
    lines.push('Performance notes:');
    for (const hint of hints) {
      lines.push(`- ${hint}`);
    }
  }

  return lines.join('\n');
}

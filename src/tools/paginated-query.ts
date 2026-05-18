/**
 * paginated_query tool
 * Executes queries with pagination support for large result sets
 */

import { executeQuery as dbExecuteQuery } from '../db/connection.js';
import { validateQuery, formatSqlError } from '../utils/query-validator.js';
import { formatQueryResults } from '../utils/formatters.js';

const MAX_PAGE = 20;

export const paginatedQueryDefinition = {
  name: 'paginated_query',
  description: 'Execute a SELECT query with pagination support. Returns results in pages for handling large datasets efficiently.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      query: {
        type: 'string',
        description: 'The base SELECT query (without OFFSET/FETCH). Must include ORDER BY clause.'
      },
      page: {
        type: 'number',
        description: 'Page number (1-based). Default: 1'
      },
      page_size: {
        type: 'number',
        description: 'Number of rows per page (1-100). Default: 50'
      },
      count_total: {
        type: 'boolean',
        description: 'Include total row count in response. Disabled by default in production because COUNT wrappers can be expensive. Default: false'
      }
    },
    required: ['query']
  }
};

export async function paginatedQuery(args: {
  query: string;
  page?: number;
  page_size?: number;
  count_total?: boolean;
}): Promise<string> {
  try {
    const page = Math.max(1, args.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, args.page_size ?? 50));
    const countTotal = args.count_total ?? false;

    if (page > MAX_PAGE) {
      return `Pagination page is capped at ${MAX_PAGE} in production-safe mode. Add a narrower WHERE clause or use keyset pagination.`;
    }

    // Validate base query
    const validation = validateQuery(args.query, false);

    if (!validation.isValid) {
      return `Query rejected: ${validation.error}`;
    }

    const rawBaseQuery = args.query.trim().replace(/;+\s*$/, '');
    if (/\bTOP\s*\(?\s*\d+/i.test(rawBaseQuery)) {
      return 'Pagination query should not include TOP. Use page_size instead so the MCP can apply OFFSET/FETCH safely.';
    }

    // Check for ORDER BY clause (required for pagination)
    const baseQuery = rawBaseQuery;
    const hasOrderBy = /ORDER\s+BY/i.test(baseQuery);

    if (!hasOrderBy) {
      return 'Pagination requires an ORDER BY clause in the query. Please add ORDER BY to your query.';
    }

    // Remove any existing OFFSET/FETCH from the query
    const cleanQuery = baseQuery
      .replace(/\s+OFFSET\s+\d+\s+ROWS?\s*(FETCH\s+(FIRST|NEXT)\s+\d+\s+ROWS?\s+ONLY)?/gi, '')
      .trim();

    // Calculate offset
    const offset = (page - 1) * pageSize;

    // Build paginated query
    const paginatedSql = `${cleanQuery} OFFSET ${offset} ROWS FETCH NEXT ${pageSize} ROWS ONLY`;

    // Execute paginated query
    const result = await dbExecuteQuery(paginatedSql);

    // Get total count if requested
    let totalRows: number | null = null;
    let totalPages: number | null = null;

    if (countTotal) {
      // Build count query by wrapping the base query
      const countQuery = `SELECT COUNT(*) AS total FROM (${cleanQuery.replace(/ORDER\s+BY\s+.+$/i, '')}) AS count_subquery`;

      try {
        const countValidation = validateQuery(countQuery, false);
        if (countValidation.isValid) {
          const countResult = await dbExecuteQuery(countValidation.modifiedQuery || countQuery);
          const totalValue = countResult.recordset[0]?.total;
          totalRows = typeof totalValue === 'number' ? totalValue : null;
          if (totalRows !== null) {
            totalPages = Math.ceil(totalRows / pageSize);
          }
        }
      } catch {
        // Count query failed, continue without total
      }
    }

    if (result.recordset.length === 0) {
      const noResultsMsg = page > 1
        ? `No results on page ${page}. Try a lower page number.`
        : 'Query executed successfully but returned no results.';
      return noResultsMsg;
    }

    // Get column names
    const columns = Object.keys(result.recordset[0]);

    // Build pagination info header
    let paginationInfo = `## Paginated Results\n`;
    paginationInfo += `- **Page**: ${page}`;
    if (totalPages !== null) {
      paginationInfo += ` of ${totalPages}`;
    }
    paginationInfo += `\n`;
    paginationInfo += `- **Page Size**: ${pageSize}\n`;
    paginationInfo += `- **Rows on this page**: ${result.recordset.length}\n`;
    if (totalRows !== null) {
      paginationInfo += `- **Total Rows**: ${totalRows}\n`;
    }
    paginationInfo += `- **Offset**: ${offset}\n\n`;

    // Navigation hints
    if (totalPages !== null) {
      const navHints: string[] = [];
      if (page > 1) {
        navHints.push(`Previous: page ${page - 1}`);
      }
      if (page < totalPages) {
        navHints.push(`Next: page ${page + 1}`);
      }
      if (navHints.length > 0) {
        paginationInfo += `**Navigation**: ${navHints.join(' | ')}\n\n`;
      }
    }

    // Format and return results
    const formattedResults = formatQueryResults(
      columns,
      result.recordset as Record<string, unknown>[],
      result.recordset.length
    );

    return paginationInfo + formattedResults;
  } catch (error) {
    return `Paginated query failed: ${formatSqlError(error)}`;
  }
}

/**
 * Query Result Pagination Utility
 * Handles pagination for large query results
 */

import { executeQuery as dbExecuteQuery } from '../db/connection.js';

export interface PaginationOptions {
  page: number;
  pageSize: number;
  orderBy?: string;
  orderDirection?: 'ASC' | 'DESC';
}

export interface PaginatedResult<T = Record<string, unknown>> {
  data: T[];
  pagination: {
    currentPage: number;
    pageSize: number;
    totalRows: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
    startRow: number;
    endRow: number;
  };
  query: {
    original: string;
    paginated: string;
    countQuery: string;
  };
  executionTimeMs: number;
}

export interface CursorPaginationOptions {
  cursor?: string;
  limit: number;
  cursorColumn: string;
  direction?: 'forward' | 'backward';
}

export interface CursorPaginatedResult<T = Record<string, unknown>> {
  data: T[];
  cursors: {
    startCursor: string | null;
    endCursor: string | null;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
  };
  executionTimeMs: number;
}

/**
 * Default pagination settings
 */
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
const MIN_PAGE_SIZE = 1;
const MAX_PAGE = 20;

/**
 * Normalize pagination options
 */
function normalizePaginationOptions(options: Partial<PaginationOptions>): PaginationOptions {
  let pageSize = options.pageSize || DEFAULT_PAGE_SIZE;
  pageSize = Math.max(MIN_PAGE_SIZE, Math.min(MAX_PAGE_SIZE, pageSize));

  let page = options.page || 1;
  page = Math.max(1, page);

  return {
    page,
    pageSize,
    orderBy: options.orderBy,
    orderDirection: options.orderDirection || 'ASC'
  };
}

/**
 * Extract base query (remove existing ORDER BY, OFFSET, FETCH)
 */
function extractBaseQuery(query: string): string {
  // Remove trailing semicolon
  let baseQuery = query.trim().replace(/;$/, '');

  // Remove existing OFFSET...FETCH clause
  baseQuery = baseQuery.replace(/\s+OFFSET\s+\d+\s+ROWS?\s*(FETCH\s+(FIRST|NEXT)\s+\d+\s+ROWS?\s+ONLY)?/gi, '');

  // Remove existing TOP clause for pagination
  baseQuery = baseQuery.replace(/\bTOP\s*\(\s*\d+\s*\)/gi, '');
  baseQuery = baseQuery.replace(/\bTOP\s+\d+\b/gi, '');

  return baseQuery.trim();
}

/**
 * Extract ORDER BY clause from query
 */
function extractOrderBy(query: string): string | null {
  const match = query.match(/ORDER\s+BY\s+(.+?)(?:OFFSET|FETCH|$)/i);
  return match ? match[1].trim() : null;
}

/**
 * Build count query from base query
 */
function buildCountQuery(baseQuery: string): string {
  // Remove ORDER BY for count query
  const queryWithoutOrder = baseQuery.replace(/ORDER\s+BY\s+.+$/i, '').trim();
  return `SELECT COUNT(*) AS total_count FROM (${queryWithoutOrder}) AS count_subquery`;
}

/**
 * Build paginated query using OFFSET-FETCH
 */
function buildPaginatedQuery(
  baseQuery: string,
  options: PaginationOptions
): string {
  const offset = (options.page - 1) * options.pageSize;

  // Check if query already has ORDER BY
  let orderByClause = extractOrderBy(baseQuery);

  // If no ORDER BY and one is specified in options, add it
  if (!orderByClause && options.orderBy) {
    orderByClause = `${options.orderBy} ${options.orderDirection}`;
  }

  // If still no ORDER BY, we need one for OFFSET-FETCH
  if (!orderByClause) {
    // Try to use first column or (SELECT NULL) as fallback
    orderByClause = '(SELECT NULL)';
  }

  // Remove existing ORDER BY from base query
  const queryWithoutOrder = baseQuery.replace(/ORDER\s+BY\s+.+$/i, '').trim();

  return `${queryWithoutOrder}
ORDER BY ${orderByClause}
OFFSET ${offset} ROWS
FETCH NEXT ${options.pageSize} ROWS ONLY`;
}

/**
 * Execute paginated query
 */
export async function executePaginatedQuery<T = Record<string, unknown>>(
  query: string,
  options: Partial<PaginationOptions> = {}
): Promise<PaginatedResult<T>> {
  const startTime = Date.now();
  const normalizedOptions = normalizePaginationOptions(options);
  if (normalizedOptions.page > MAX_PAGE) {
    throw new Error(`Pagination page is capped at ${MAX_PAGE} in production-safe mode.`);
  }
  const baseQuery = extractBaseQuery(query);

  // Build queries
  const countQuery = buildCountQuery(baseQuery);
  const paginatedQuery = buildPaginatedQuery(baseQuery, normalizedOptions);

  // Execute count query
  const countResult = await dbExecuteQuery<{ total_count: number }>(countQuery);
  const totalRows = countResult.recordset[0]?.total_count || 0;

  // Execute paginated query
  const dataResult = await dbExecuteQuery<T>(paginatedQuery);

  // Calculate pagination metadata
  const totalPages = Math.ceil(totalRows / normalizedOptions.pageSize);
  const startRow = (normalizedOptions.page - 1) * normalizedOptions.pageSize + 1;
  const endRow = Math.min(startRow + dataResult.recordset.length - 1, totalRows);

  return {
    data: dataResult.recordset,
    pagination: {
      currentPage: normalizedOptions.page,
      pageSize: normalizedOptions.pageSize,
      totalRows,
      totalPages,
      hasNextPage: normalizedOptions.page < totalPages,
      hasPreviousPage: normalizedOptions.page > 1,
      startRow: dataResult.recordset.length > 0 ? startRow : 0,
      endRow: dataResult.recordset.length > 0 ? endRow : 0
    },
    query: {
      original: query,
      paginated: paginatedQuery,
      countQuery
    },
    executionTimeMs: Date.now() - startTime
  };
}

/**
 * Execute cursor-based pagination (more efficient for large datasets)
 */
export async function executeCursorPaginatedQuery<T = Record<string, unknown>>(
  baseQuery: string,
  options: CursorPaginationOptions
): Promise<CursorPaginatedResult<T>> {
  const startTime = Date.now();
  const { cursor, limit, cursorColumn, direction = 'forward' } = options;

  // Build cursor condition
  let cursorCondition = '';
  if (cursor) {
    const operator = direction === 'forward' ? '>' : '<';
    cursorCondition = `AND ${cursorColumn} ${operator} '${cursor}'`;
  }

  // Build query with cursor
  const orderDirection = direction === 'forward' ? 'ASC' : 'DESC';
  const queryWithCursor = `
    SELECT TOP ${limit + 1} *
    FROM (${baseQuery}) AS cursor_subquery
    WHERE 1=1 ${cursorCondition}
    ORDER BY ${cursorColumn} ${orderDirection}
  `;

  const result = await dbExecuteQuery<T>(queryWithCursor);
  const records = result.recordset;

  // Check if there are more results
  const hasMore = records.length > limit;
  const data = hasMore ? records.slice(0, limit) : records;

  // Extract cursors
  const startCursor = data.length > 0 ? String((data[0] as any)[cursorColumn]) : null;
  const endCursor = data.length > 0 ? String((data[data.length - 1] as any)[cursorColumn]) : null;

  return {
    data,
    cursors: {
      startCursor,
      endCursor,
      hasNextPage: direction === 'forward' ? hasMore : cursor !== undefined,
      hasPreviousPage: direction === 'forward' ? cursor !== undefined : hasMore
    },
    executionTimeMs: Date.now() - startTime
  };
}

/**
 * Format paginated result for display
 */
export function formatPaginatedResult<T>(result: PaginatedResult<T>): string {
  const { pagination } = result;

  let output = `## Query Results (Page ${pagination.currentPage} of ${pagination.totalPages})\n\n`;
  output += `**Showing rows ${pagination.startRow}-${pagination.endRow} of ${pagination.totalRows}**\n\n`;

  // Navigation info
  const navParts: string[] = [];
  if (pagination.hasPreviousPage) {
    navParts.push(`â† Previous (Page ${pagination.currentPage - 1})`);
  }
  if (pagination.hasNextPage) {
    navParts.push(`Next (Page ${pagination.currentPage + 1}) â†’`);
  }

  if (navParts.length > 0) {
    output += `Navigation: ${navParts.join(' | ')}\n\n`;
  }

  output += `---\n\n`;

  // Format data as table
  if (result.data.length > 0) {
    const columns = Object.keys(result.data[0] as object);

    // Header
    output += '| ' + columns.join(' | ') + ' |\n';
    output += '| ' + columns.map(() => '---').join(' | ') + ' |\n';

    // Rows
    result.data.forEach(row => {
      const values = columns.map(col => {
        const val = (row as any)[col];
        if (val === null) return 'NULL';
        if (val === undefined) return '';
        return String(val).substring(0, 50);
      });
      output += '| ' + values.join(' | ') + ' |\n';
    });
  } else {
    output += '*No data found*\n';
  }

  output += `\n---\n`;
  output += `*Execution time: ${result.executionTimeMs}ms*\n`;

  return output;
}

/**
 * Create pagination helper for iterating through all pages
 */
export function createPaginationIterator<T = Record<string, unknown>>(
  query: string,
  pageSize: number = DEFAULT_PAGE_SIZE
) {
  let currentPage = 0;
  let totalPages = -1;

  return {
    async next(): Promise<{ done: boolean; value?: PaginatedResult<T> }> {
      currentPage++;

      if (totalPages !== -1 && currentPage > totalPages) {
        return { done: true };
      }

      const result = await executePaginatedQuery<T>(query, {
        page: currentPage,
        pageSize
      });

      totalPages = result.pagination.totalPages;

      if (result.data.length === 0) {
        return { done: true };
      }

      return { done: false, value: result };
    },

    reset(): void {
      currentPage = 0;
      totalPages = -1;
    },

    getCurrentPage(): number {
      return currentPage;
    },

    getTotalPages(): number {
      return totalPages;
    }
  };
}

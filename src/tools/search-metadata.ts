/**
 * search_metadata tool
 * Search for tables and columns by keyword
 */

import { executeQuery } from '../db/connection.js';
import { formatSearchResults } from '../utils/formatters.js';
import { formatSqlError } from '../utils/query-validator.js';
import { quoteLiteral } from '../utils/sql-safety.js';

interface SearchRow {
  TABLE_SCHEMA: string;
  TABLE_NAME: string;
  COLUMN_NAME: string;
  DATA_TYPE: string;
  MATCH_TYPE: string;
}

export const searchMetadataDefinition = {
  name: 'search_metadata',
  description: 'Search for tables and columns containing a specific keyword. Useful for finding where certain data is stored in large databases.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      keyword: {
        type: 'string',
        description: 'The keyword to search for in table and column names'
      },
      search_type: {
        type: 'string',
        enum: ['all', 'tables', 'columns'],
        description: 'What to search: "all" (default), "tables" only, or "columns" only'
      }
    },
    required: ['keyword']
  }
};

export async function searchMetadata(args: {
  keyword: string;
  search_type?: 'all' | 'tables' | 'columns';
}): Promise<string> {
  try {
    const searchType = args.search_type || 'all';
    const rawKeyword = args.keyword.trim();
    if (rawKeyword.length < 2 || rawKeyword.length > 64) {
      return 'Metadata search keyword must be between 2 and 64 characters.';
    }
    const keyword = rawKeyword.replace(/[\\%_\[]/g, match => `\\${match}`);
    const likePattern = quoteLiteral(`%${keyword}%`);

    let query = '';

    if (searchType === 'all' || searchType === 'tables') {
      // Search table names
      query += `
        SELECT
          TABLE_SCHEMA,
          TABLE_NAME,
          '' as COLUMN_NAME,
          TABLE_TYPE as DATA_TYPE,
          'TABLE' as MATCH_TYPE
        FROM INFORMATION_SCHEMA.TABLES
        WHERE TABLE_NAME LIKE ${likePattern} ESCAPE '\\'
      `;
    }

    if (searchType === 'all') {
      query += ' UNION ALL ';
    }

    if (searchType === 'all' || searchType === 'columns') {
      // Search column names
      query += `
        SELECT
          TABLE_SCHEMA,
          TABLE_NAME,
          COLUMN_NAME,
          DATA_TYPE,
          'COLUMN' as MATCH_TYPE
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE COLUMN_NAME LIKE ${likePattern} ESCAPE '\\'
      `;
    }

    query += ' ORDER BY TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME';

    const result = await executeQuery<SearchRow>(query);

    // Format results
    const formattedResults = result.recordset.map(row => ({
      table: `${row.TABLE_SCHEMA}.${row.TABLE_NAME}`,
      column: row.MATCH_TYPE === 'TABLE'
        ? `[Table Match: ${row.DATA_TYPE}]`
        : row.COLUMN_NAME,
      type: row.DATA_TYPE
    }));

    return formatSearchResults(args.keyword, formattedResults);
  } catch (error) {
    return `Error searching metadata: ${formatSqlError(error)}`;
  }
}

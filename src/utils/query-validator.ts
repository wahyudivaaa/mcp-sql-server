/**
 * Query Validator
 * Ensures only safe read-only operations are executed
 */

// Write verbs are blocked unless the active server and environment explicitly allow writes.
const WRITE_KEYWORDS = [
  'INSERT',
  'UPDATE',
  'DELETE',
  'MERGE'
];

// These are always blocked, including on write-enabled connections.
const ALWAYS_FORBIDDEN_KEYWORDS = [
  'DROP',
  'TRUNCATE',
  'ALTER',
  'CREATE',
  'EXEC',
  'EXECUTE',
  'GRANT',
  'REVOKE',
  'DENY',
  'BACKUP',
  'RESTORE',
  'SHUTDOWN',
  'KILL',
  'DBCC',
  'BULK',
  'WAITFOR',
  'USE',
  'DECLARE',
  'CURSOR',
  'PRINT',
  'OPENROWSET',
  'OPENDATASOURCE',
  'OPENQUERY',
  'RECONFIGURE',
  'sp_',
  'xp_'
];

// Maximum number of rows to return (safety limit)
const MAX_ROWS = 100;
const MAX_OFFSET_ROWS = 2000;

export interface ValidationResult {
  isValid: boolean;
  error?: string;
  modifiedQuery?: string;
}

const AGGREGATE_PATTERN = /\b(COUNT|SUM|AVG|MIN|MAX)\s*\(/i;
const METADATA_PATTERN = /\b(INFORMATION_SCHEMA|SYS\.)\b/i;
const TOP_LEVEL_VERB_PATTERN = /^(SELECT|WITH|INSERT|UPDATE|DELETE|MERGE)\b/i;

function reject(error: string): ValidationResult {
  return { isValid: false, error };
}

function containsForbiddenKeyword(normalizedQuery: string, keyword: string): boolean {
  if (keyword.endsWith('_')) {
    return new RegExp(`\\b${keyword}`, 'i').test(normalizedQuery);
  }

  return new RegExp(`\\b${keyword}\\b`, 'i').test(normalizedQuery);
}

function getJoinOnClauses(normalizedQuery: string): string[] {
  const clauses: string[] = [];
  const regex = /\bJOIN\b.*?\bON\b(.*?)(?=\bJOIN\b|\bWHERE\b|\bGROUP BY\b|\bHAVING\b|\bORDER BY\b|\bUNION\b|\bOPTION\b|$)/gi;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(normalizedQuery)) !== null) {
    clauses.push(match[1] || '');
  }

  return clauses;
}

function hasOrInJoinPredicate(normalizedQuery: string): boolean {
  return getJoinOnClauses(normalizedQuery).some(clause => /\bOR\b/i.test(clause));
}

function hasNonSargableDateWhere(normalizedQuery: string): boolean {
  const whereIndex = normalizedQuery.indexOf(' WHERE ');
  if (whereIndex === -1) {
    return false;
  }

  const whereClause = normalizedQuery.slice(whereIndex);
  return /CONVERT\s*\(\s*DATE\s*,/i.test(whereClause) ||
    /CAST\s*\([^)]*\s+AS\s+DATE\s*\)/i.test(whereClause);
}

function hasLeadingWildcardLike(normalizedQuery: string): boolean {
  return /\bLIKE\s+N?'%/i.test(normalizedQuery);
}

function hasTopLevelWhere(normalizedQuery: string): boolean {
  return /\bWHERE\b/i.test(normalizedQuery);
}

function getTopLevelVerb(normalizedQuery: string): string | null {
  const match = normalizedQuery.match(TOP_LEVEL_VERB_PATTERN);
  return match ? match[1].toUpperCase() : null;
}

function hasLargeOffset(normalizedQuery: string): boolean {
  const match = normalizedQuery.match(/\bOFFSET\s+(\d+)\s+ROWS?\b/i);
  return match ? Number(match[1]) > MAX_OFFSET_ROWS : false;
}

function hasExcessiveRowRequest(normalizedQuery: string): boolean {
  const topMatch = normalizedQuery.match(/\bTOP\s*\(?\s*(\d+)\s*\)?/i);
  if (topMatch && Number(topMatch[1]) > MAX_ROWS) {
    return true;
  }

  const fetchMatch = normalizedQuery.match(/\bFETCH\s+(?:FIRST|NEXT)\s+(\d+)\s+ROWS?\s+ONLY\b/i);
  return fetchMatch ? Number(fetchMatch[1]) > MAX_ROWS : false;
}

function validateProductionReadSafety(normalizedQuery: string): ValidationResult {
  if (hasExcessiveRowRequest(normalizedQuery)) {
    return reject(
      `Production safety guard: result size is capped at ${MAX_ROWS} rows. Lower TOP/FETCH or add a narrower WHERE clause.`
    );
  }

  if (/\bOPTION\s*\(/i.test(normalizedQuery)) {
    return reject(
      'Production safety guard: query hints via OPTION(...) are blocked for AI-generated production queries.'
    );
  }

  if (/\bWITH\s*\([^)]*\b(NOLOCK|READUNCOMMITTED|HOLDLOCK|SERIALIZABLE|TABLOCK|TABLOCKX|UPDLOCK|XLOCK|PAGLOCK|ROWLOCK|INDEX|FORCESEEK|FORCESCAN)\b/i.test(normalizedQuery)) {
    return reject(
      'Production safety guard: table hints are blocked. They can force bad plans, dirty reads, stronger locks, or blocking behavior on production.'
    );
  }

  if (/\bORDER\s+BY\b[\s\S]*\bNEWID\s*\(/i.test(normalizedQuery)) {
    return reject(
      'Production safety guard: ORDER BY NEWID() is blocked because it can sort large production tables just to return random rows.'
    );
  }

  if (/\bFOR\s+(XML|JSON)\b/i.test(normalizedQuery)) {
    return reject(
      'Production safety guard: FOR XML/JSON output shaping is blocked because it can generate large CPU-heavy responses. Return bounded rows and let the client format them.'
    );
  }

  if (/\bSYS\.DM_/i.test(normalizedQuery) || /\bSYS\.(MASTER_FILES|SERVER_|ENDPOINTS|LOGINS|SQL_LOGINS)\b/i.test(normalizedQuery)) {
    return reject(
      'Production safety guard: server-level DMVs/catalogs are blocked in execute_query. Use dedicated metadata tools with bounded queries.'
    );
  }

  if (/\bINTO\s+(#|##|@|\[?TEMPDB\b)/i.test(normalizedQuery)) {
    return reject(
      'Production safety guard: SELECT INTO/temp object writes are blocked.'
    );
  }

  if (hasLargeOffset(normalizedQuery)) {
    return reject(
      `Production safety guard: OFFSET is capped at ${MAX_OFFSET_ROWS} rows. Use a narrower WHERE clause or keyset pagination.`
    );
  }

  if (/\bCROSS\s+JOIN\b/i.test(normalizedQuery)) {
    return reject(
      'Production safety guard: CROSS JOIN is blocked because it can multiply rows very quickly on production data.'
    );
  }

  if (hasOrInJoinPredicate(normalizedQuery)) {
    return reject(
      'Production safety guard: JOIN predicates containing OR are blocked because they often force scans and can spike CPU. Split the query into separate joins/UNION ALL queries keyed by one indexed column at a time.'
    );
  }

  if (hasNonSargableDateWhere(normalizedQuery)) {
    return reject(
      'Production safety guard: CONVERT(date, column) or CAST(column AS date) in WHERE is blocked because it prevents index seeks. Use a range filter, e.g. column >= \'2026-05-17\' AND column < \'2026-05-18\'.'
    );
  }

  if (/\bWHERE\b[\s\S]*\b(LOWER|UPPER|LTRIM|RTRIM|ISNULL|COALESCE)\s*\(/i.test(normalizedQuery)) {
    return reject(
      'Production safety guard: functions on columns in WHERE are blocked because they often prevent index seeks. Normalize the value before querying or use a persisted/indexed computed column.'
    );
  }

  if (/\bWHERE\b[\s\S]*\bOR\b[\s\S]*\bIS\s+NULL\b/i.test(normalizedQuery)) {
    return reject(
      'Production safety guard: optional-filter patterns such as column = value OR value IS NULL are blocked because they can produce scan-friendly plans. Generate separate SQL for each filter case.'
    );
  }

  if (/\bCOUNT\s*\(\s*DISTINCT\b/i.test(normalizedQuery) && /\bJOIN\b/i.test(normalizedQuery)) {
    return reject(
      'Production safety guard: COUNT(DISTINCT ...) over joins is blocked. First narrow the data with a date/key filter, or fetch a small TOP sample instead of aggregating production tables.'
    );
  }

  if (!METADATA_PATTERN.test(normalizedQuery) && /\bSELECT\s+DISTINCT\b/i.test(normalizedQuery) && /\bJOIN\b/i.test(normalizedQuery) && !hasTopLevelWhere(normalizedQuery)) {
    return reject(
      'Production safety guard: SELECT DISTINCT over joined application tables requires a selective WHERE clause to avoid sorting/deduplicating a large production result set.'
    );
  }

  if (/\b\w+_ANTROL\b/i.test(normalizedQuery) && /\bJOIN\b/i.test(normalizedQuery) && AGGREGATE_PATTERN.test(normalizedQuery)) {
    return reject(
      'Production safety guard: aggregate queries that join ANTROL databases are blocked. Query one side by specific NoReg/NoReservasi or a narrow date range, then join only after confirming indexes.'
    );
  }

  if (!METADATA_PATTERN.test(normalizedQuery) && AGGREGATE_PATTERN.test(normalizedQuery) && /\bFROM\b/i.test(normalizedQuery) && !hasTopLevelWhere(normalizedQuery)) {
    return reject(
      'Production safety guard: aggregate queries on application tables require a selective WHERE clause. Add an indexed key or date range before running COUNT/SUM/AVG/MIN/MAX.'
    );
  }

  if (!METADATA_PATTERN.test(normalizedQuery) && /\bGROUP BY\b/i.test(normalizedQuery) && !hasTopLevelWhere(normalizedQuery)) {
    return reject(
      'Production safety guard: GROUP BY on application tables requires a selective WHERE clause to avoid full-table aggregation.'
    );
  }

  if (!METADATA_PATTERN.test(normalizedQuery) && hasLeadingWildcardLike(normalizedQuery) && /\bJOIN\b/i.test(normalizedQuery)) {
    return reject(
      'Production safety guard: leading-wildcard LIKE searches across joined application tables are blocked. Search by exact key/prefix or query one table at a time.'
    );
  }

  return { isValid: true };
}

function validateWriteSafety(normalizedQuery: string): ValidationResult {
  const verb = getTopLevelVerb(normalizedQuery);

  if (normalizedQuery.startsWith('WITH') && /\)\s*(INSERT|UPDATE|DELETE|MERGE)\b/i.test(normalizedQuery)) {
    return reject(
      'Production safety guard: DML statements after CTEs are blocked for AI-generated queries. Use reviewed scripts for writes.'
    );
  }

  if (!verb || !WRITE_KEYWORDS.includes(verb)) {
    return { isValid: true };
  }

  if (verb === 'INSERT' && /\bSELECT\b/i.test(normalizedQuery)) {
    return reject(
      'Production safety guard: INSERT ... SELECT is blocked for AI-generated queries. Use an explicit, reviewed migration script instead.'
    );
  }

  if ((verb === 'UPDATE' || verb === 'DELETE' || verb === 'MERGE') && !hasTopLevelWhere(normalizedQuery)) {
    return reject(
      `Production safety guard: ${verb} requires a selective WHERE clause.`
    );
  }

  return { isValid: true };
}

/**
 * Validate a SQL query for safety
 * @param query The SQL query to validate
 * @param allowWrite If true, bypasses the SELECT-only restriction
 */
export function validateQuery(query: string, allowWrite: boolean = false): ValidationResult {
  // Remove comments and normalize whitespace
  const normalizedQuery = query
    .replace(/--.*$/gm, '') // Remove single-line comments
    .replace(/\/\*[\s\S]*?\*\//g, '') // Remove multi-line comments
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

  // Check if query is empty
  if (!normalizedQuery) {
    return {
      isValid: false,
      error: 'Query is empty'
    };
  }

  for (const keyword of ALWAYS_FORBIDDEN_KEYWORDS) {
    if (containsForbiddenKeyword(normalizedQuery, keyword)) {
      return {
        isValid: false,
        error: `Query contains forbidden keyword: ${keyword}. Administrative SQL is blocked for production safety.`
      };
    }
  }

  const topLevelVerb = getTopLevelVerb(normalizedQuery);

  if (!allowWrite) {
    // Check if query starts with SELECT (or WITH for CTEs)
    if (!normalizedQuery.startsWith('SELECT') && !normalizedQuery.startsWith('WITH')) {
      return {
        isValid: false,
        error: 'Only SELECT queries are allowed. This server operates in read-only mode. To enable write access, update servers.json.'
      };
    }

    // Check for dangerous keywords
    for (const keyword of WRITE_KEYWORDS) {
      if (containsForbiddenKeyword(normalizedQuery, keyword)) {
        return {
          isValid: false,
          error: `Query contains forbidden keyword: ${keyword}. Only read-only SELECT operations are allowed.`
        };
      }
    }
  } else if (!topLevelVerb || (!['SELECT', 'WITH', ...WRITE_KEYWORDS].includes(topLevelVerb))) {
    return {
      isValid: false,
      error: 'Only SELECT and tightly guarded DML statements are allowed. Administrative SQL is always blocked.'
    };
  } else {
    const writeSafety = validateWriteSafety(normalizedQuery);
    if (!writeSafety.isValid) {
      return writeSafety;
    }
  }

  // Check for multiple statements (semicolon followed by another statement)
  const statementCount = normalizedQuery.split(';').filter(s => s.trim().length > 0).length;
  if (statementCount > 1) {
    return {
      isValid: false,
      error: 'Multiple SQL statements are not allowed for safety. Please submit one command at a time.'
    };
  }

  const productionSafety = validateProductionReadSafety(normalizedQuery);
  if (!productionSafety.isValid) {
    return productionSafety;
  }

  // Add row limiting ONLY for SELECT queries (if write is allowed, non-SELECT won't match)
  const modifiedQuery = addRowLimitIfNeeded(query);

  return {
    isValid: true,
    modifiedQuery
  };
}


/**
 * Add TOP clause to SELECT queries if not already present
 */
function addRowLimitIfNeeded(query: string): string {
  const upperQuery = query.toUpperCase().trim();

  // Check if already has TOP or OFFSET/FETCH
  if (upperQuery.includes(' TOP ') ||
      upperQuery.includes(' TOP(') ||
      upperQuery.includes('OFFSET') ||
      upperQuery.includes('FETCH')) {
    return query;
  }

  // Handle queries starting with WITH (CTEs)
  if (upperQuery.startsWith('WITH')) {
    // Find the final SELECT after CTEs
    const selectMatch = query.match(/\)\s*SELECT\s+/i);
    if (selectMatch && selectMatch.index !== undefined) {
      const insertPos = selectMatch.index + selectMatch[0].length;
      return query.slice(0, insertPos) + `TOP ${MAX_ROWS} ` + query.slice(insertPos);
    }
    return query;
  }

  // Standard SELECT query
  const selectMatch = query.match(/^(\s*SELECT\s+)(DISTINCT\s+)?/i);
  if (selectMatch) {
    const prefix = selectMatch[0];
    return prefix + `TOP ${MAX_ROWS} ` + query.slice(prefix.length);
  }

  return query;
}

/**
 * Format SQL error messages to be more human-readable
 */
export function formatSqlError(error: unknown): string {
  if (error instanceof Error) {
    const message = error.message;
    const lowerMessage = message.toLowerCase();

    // Common SQL Server error patterns
    if (message.includes('Login failed')) {
      return 'Database authentication failed. Please check your credentials in the connection string.';
    }
    if (message.includes('Cannot open database')) {
      return 'Cannot access the specified database. Please verify the database name exists and you have permission.';
    }
    if (message.includes('Invalid object name')) {
      const match = message.match(/Invalid object name '(.+)'/);
      return match
        ? `Table or view '${match[1]}' does not exist in the current database.`
        : 'The specified table or view does not exist.';
    }
    if (message.includes('Invalid column name')) {
      const match = message.match(/Invalid column name '(.+)'/);
      return match
        ? `Column '${match[1]}' does not exist in the specified table.`
        : 'The specified column does not exist.';
    }
    if (message.includes('Incorrect syntax')) {
      return `SQL syntax error: ${message}`;
    }
    if (lowerMessage.includes('timeout')) {
      return 'Query timed out. Consider adding more specific WHERE conditions to reduce the result set.';
    }

    return message;
  }

  return 'An unknown database error occurred.';
}

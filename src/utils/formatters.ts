/**
 * Formatters for SQL Server metadata
 * Provides human-readable output for AI consumption
 */

export interface ColumnInfo {
  name: string;
  type: string;
  maxLength: number | null;
  precision: number | null;
  scale: number | null;
  isNullable: boolean;
  isPrimaryKey: boolean;
  isIdentity: boolean;
  defaultValue: string | null;
}

export interface TableInfo {
  schema: string;
  name: string;
  fullName: string;
  type: 'TABLE' | 'VIEW';
  rowCount?: number;
}

export interface RelationshipInfo {
  constraintName: string;
  fromTable: string;
  fromColumn: string;
  toTable: string;
  toColumn: string;
}

/**
 * Format column information for AI consumption
 */
export function formatColumnInfo(column: ColumnInfo): string {
  const parts: string[] = [];

  // Column name and type
  let typeStr = column.type.toUpperCase();
  if (column.maxLength && column.type.toLowerCase().includes('char')) {
    typeStr += column.maxLength === -1 ? '(MAX)' : `(${column.maxLength})`;
  } else if (column.precision !== null && column.scale !== null &&
             ['decimal', 'numeric'].includes(column.type.toLowerCase())) {
    typeStr += `(${column.precision},${column.scale})`;
  }

  parts.push(`${column.name} ${typeStr}`);

  // Constraints
  const constraints: string[] = [];
  if (column.isPrimaryKey) constraints.push('PRIMARY KEY');
  if (column.isIdentity) constraints.push('IDENTITY');
  if (!column.isNullable) constraints.push('NOT NULL');
  if (column.defaultValue) constraints.push(`DEFAULT ${column.defaultValue}`);

  if (constraints.length > 0) {
    parts.push(`[${constraints.join(', ')}]`);
  }

  return parts.join(' ');
}

/**
 * Format table list for display
 */
export function formatTableList(tables: TableInfo[]): string {
  if (tables.length === 0) {
    return 'No tables found in the database.';
  }

  const lines: string[] = [];
  lines.push(`Found ${tables.length} table(s):\n`);

  // Group by schema
  const bySchema = new Map<string, TableInfo[]>();
  for (const table of tables) {
    const existing = bySchema.get(table.schema) || [];
    existing.push(table);
    bySchema.set(table.schema, existing);
  }

  for (const [schema, schemaTables] of bySchema) {
    if (bySchema.size > 1) {
      lines.push(`\n[${schema}]`);
    }
    for (const table of schemaTables) {
      const suffix = table.type === 'VIEW' ? ' (VIEW)' : '';
      const rowInfo = table.rowCount !== undefined ? ` - ~${table.rowCount.toLocaleString()} rows` : '';
      lines.push(`  â€¢ ${table.name}${suffix}${rowInfo}`);
    }
  }

  return lines.join('\n');
}

/**
 * Format table description with columns
 */
export function formatTableDescription(
  tableName: string,
  columns: ColumnInfo[],
  relationships: RelationshipInfo[]
): string {
  const lines: string[] = [];

  lines.push(`Table: ${tableName}`);
  lines.push('â•'.repeat(50));
  lines.push('\nColumns:');

  for (const col of columns) {
    lines.push(`  â€¢ ${formatColumnInfo(col)}`);
  }

  if (relationships.length > 0) {
    lines.push('\nRelationships (Foreign Keys):');
    for (const rel of relationships) {
      lines.push(`  â€¢ ${rel.fromColumn} â†’ ${rel.toTable}.${rel.toColumn}`);
    }
  }

  return lines.join('\n');
}

/**
 * Format query results as a table
 */
export function formatQueryResults(
  columns: string[],
  rows: Record<string, unknown>[],
  totalRows: number
): string {
  if (rows.length === 0) {
    return 'Query returned no results.';
  }

  const lines: string[] = [];

  // Add header
  lines.push(`Results (${rows.length}${totalRows > rows.length ? ` of ${totalRows}` : ''} rows):\n`);

  // Create simple table format
  lines.push(columns.join(' | '));
  lines.push(columns.map(() => '---').join(' | '));

  for (const row of rows) {
    const values = columns.map(col => {
      const val = row[col];
      if (val === null) return 'NULL';
      if (val instanceof Date) return val.toISOString();
      return String(val);
    });
    lines.push(values.join(' | '));
  }

  return lines.join('\n');
}

/**
 * Format search results
 */
export function formatSearchResults(
  keyword: string,
  results: Array<{ table: string; column: string; type: string }>
): string {
  if (results.length === 0) {
    return `No tables or columns found matching "${keyword}".`;
  }

  const lines: string[] = [];
  lines.push(`Found ${results.length} match(es) for "${keyword}":\n`);

  // Group by table
  const byTable = new Map<string, Array<{ column: string; type: string }>>();
  for (const result of results) {
    const existing = byTable.get(result.table) || [];
    existing.push({ column: result.column, type: result.type });
    byTable.set(result.table, existing);
  }

  for (const [table, cols] of byTable) {
    lines.push(`[${table}]`);
    for (const col of cols) {
      lines.push(`  â€¢ ${col.column} (${col.type})`);
    }
  }

  return lines.join('\n');
}

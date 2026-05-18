/**
 * Shared helpers for building production-safe SQL snippets.
 */

const SIMPLE_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_@$#]*$/;

export interface SchemaObjectName {
  schema: string;
  name: string;
}

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) {
    return fallback;
  }

  return Math.max(min, Math.min(max, Math.trunc(numeric)));
}

export function quoteLiteral(value: string): string {
  return `N'${value.replace(/'/g, "''")}'`;
}

export function assertSimpleIdentifier(value: string, label: string = 'identifier'): string {
  const trimmed = value.trim().replace(/^\[|\]$/g, '');
  if (!SIMPLE_IDENTIFIER.test(trimmed)) {
    throw new Error(`Invalid ${label}: only simple SQL identifiers are allowed.`);
  }

  return trimmed;
}

export function quoteIdentifier(value: string): string {
  return `[${assertSimpleIdentifier(value).replace(/]/g, ']]')}]`;
}

export function parseSchemaObjectName(input: string, defaultSchema: string = 'dbo'): SchemaObjectName {
  const parts = input.split('.').map(part => part.trim()).filter(Boolean);
  if (parts.length === 0 || parts.length > 2) {
    throw new Error('Invalid object name: use table or schema.table format.');
  }

  if (parts.length === 1) {
    return {
      schema: assertSimpleIdentifier(defaultSchema, 'schema'),
      name: assertSimpleIdentifier(parts[0], 'object name')
    };
  }

  return {
    schema: assertSimpleIdentifier(parts[0], 'schema'),
    name: assertSimpleIdentifier(parts[1], 'object name')
  };
}

export function formatTwoPartName(objectName: SchemaObjectName): string {
  return `${objectName.schema}.${objectName.name}`;
}

export function quoteTwoPartIdentifier(objectName: SchemaObjectName): string {
  return `${quoteIdentifier(objectName.schema)}.${quoteIdentifier(objectName.name)}`;
}

export function parseColumnList(input?: string): string {
  if (!input || input.trim() === '*') {
    return '*';
  }

  const columns = input.split(',').map(column => column.trim()).filter(Boolean);
  if (columns.length === 0 || columns.length > 30) {
    throw new Error('Invalid column list: provide between 1 and 30 simple column names.');
  }

  return columns.map(column => quoteIdentifier(column)).join(', ');
}

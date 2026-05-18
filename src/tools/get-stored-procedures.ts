/**
 * get_stored_procedures tool
 * Lists stored procedures and their parameters
 */

import { executeQuery } from '../db/connection.js';
import { formatSqlError } from '../utils/query-validator.js';

interface SPRow {
  schema_name: string;
  procedure_name: string;
  create_date: Date;
  modify_date: Date;
}

interface ParamRow {
  procedure_name: string;
  parameter_name: string;
  data_type: string;
  max_length: number;
  is_output: boolean;
  has_default: boolean;
}

export const getStoredProceduresDefinition = {
  name: 'get_stored_procedures',
  description: 'List all stored procedures in the database with their parameters. Useful for understanding available business logic.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      name_filter: {
        type: 'string',
        description: 'Filter procedures by name (supports LIKE pattern, e.g., "sp_Registrasi%")'
      },
      include_params: {
        type: 'boolean',
        description: 'Include parameter details for each procedure. Default: true'
      }
    },
    required: []
  }
};

export async function getStoredProcedures(args: {
  name_filter?: string;
  include_params?: boolean;
}): Promise<string> {
  try {
    const includeParams = args.include_params !== false;

    // Build filter
    let whereClause = "WHERE p.type = 'P' AND p.is_ms_shipped = 0";
    if (args.name_filter) {
      const filter = args.name_filter.replace(/'/g, "''");
      whereClause += ` AND p.name LIKE '${filter}'`;
    }

    // Get stored procedures
    const spQuery = `
      SELECT TOP 100
        s.name as schema_name,
        p.name as procedure_name,
        p.create_date,
        p.modify_date
      FROM sys.procedures p
      INNER JOIN sys.schemas s ON p.schema_id = s.schema_id
      ${whereClause}
      ORDER BY s.name, p.name
    `;

    const spResult = await executeQuery<SPRow>(spQuery);

    if (spResult.recordset.length === 0) {
      return args.name_filter
        ? `No stored procedures found matching '${args.name_filter}'.`
        : 'No user stored procedures found in this database.';
    }

    // Get parameters if requested
    let paramMap = new Map<string, ParamRow[]>();
    if (includeParams) {
      const paramQuery = `
        SELECT TOP 500
          OBJECT_NAME(p.object_id) as procedure_name,
          p.name as parameter_name,
          t.name as data_type,
          p.max_length,
          p.is_output,
          p.has_default_value as has_default
        FROM sys.parameters p
        INNER JOIN sys.types t ON p.user_type_id = t.user_type_id
        INNER JOIN sys.procedures pr ON p.object_id = pr.object_id
        WHERE pr.is_ms_shipped = 0
        ORDER BY OBJECT_NAME(p.object_id), p.parameter_id
      `;

      const paramResult = await executeQuery<ParamRow>(paramQuery);

      for (const param of paramResult.recordset) {
        const existing = paramMap.get(param.procedure_name) || [];
        existing.push(param);
        paramMap.set(param.procedure_name, existing);
      }
    }

    // Format output
    const lines: string[] = [];
    lines.push(`Stored Procedures (${spResult.recordset.length} found):`);
    lines.push('â•'.repeat(60));

    for (const sp of spResult.recordset) {
      lines.push('');
      lines.push(`[${sp.schema_name}.${sp.procedure_name}]`);
      lines.push(`  Created: ${sp.create_date.toISOString().split('T')[0]}`);

      if (includeParams) {
        const params = paramMap.get(sp.procedure_name) || [];
        if (params.length === 0) {
          lines.push('  Parameters: (none)');
        } else {
          lines.push('  Parameters:');
          for (const param of params) {
            const output = param.is_output ? ' OUTPUT' : '';
            const def = param.has_default ? ' = default' : '';
            lines.push(`    ${param.parameter_name} ${param.data_type}${output}${def}`);
          }
        }
      }
    }

    return lines.join('\n');
  } catch (error) {
    return `Error getting stored procedures: ${formatSqlError(error)}`;
  }
}

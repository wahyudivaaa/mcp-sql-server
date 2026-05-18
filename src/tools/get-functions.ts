/**
 * get_functions tool
 * Lists user-defined functions in the database
 */

import { executeQuery } from '../db/connection.js';
import { formatSqlError } from '../utils/query-validator.js';

interface FunctionRow {
  schema_name: string;
  function_name: string;
  function_type: string;
  return_type: string;
  create_date: Date;
}

interface ParamRow {
  function_name: string;
  parameter_name: string;
  data_type: string;
  max_length: number;
  is_output: boolean;
}

export const getFunctionsDefinition = {
  name: 'get_functions',
  description: 'List all user-defined functions in the database with their parameters and return types. Includes scalar functions and table-valued functions.',
  inputSchema: {
    type: 'object' as const,
    properties: {
      name_filter: {
        type: 'string',
        description: 'Filter functions by name (supports LIKE pattern, e.g., "Get%")'
      },
      function_type: {
        type: 'string',
        enum: ['all', 'scalar', 'table'],
        description: 'Filter by function type: "scalar" for scalar functions, "table" for table-valued functions, "all" for both. Default: all'
      },
      include_params: {
        type: 'boolean',
        description: 'Include parameter details for each function. Default: true'
      }
    },
    required: []
  }
};

export async function getFunctions(args: {
  name_filter?: string;
  function_type?: 'all' | 'scalar' | 'table';
  include_params?: boolean;
}): Promise<string> {
  try {
    const includeParams = args.include_params !== false;

    // Build type filter
    let typeFilter = "o.type IN ('FN', 'IF', 'TF', 'AF')"; // All function types
    if (args.function_type === 'scalar') {
      typeFilter = "o.type = 'FN'"; // Scalar functions only
    } else if (args.function_type === 'table') {
      typeFilter = "o.type IN ('IF', 'TF')"; // Table-valued functions only
    }

    // Build name filter
    let nameFilter = '';
    if (args.name_filter) {
      const filter = args.name_filter.replace(/'/g, "''");
      nameFilter = `AND o.name LIKE '${filter}'`;
    }

    // Get functions
    const funcQuery = `
      SELECT TOP 100
        s.name as schema_name,
        o.name as function_name,
        o.type_desc as function_type,
        CASE
          WHEN o.type = 'FN' THEN TYPE_NAME(r.user_type_id)
          ELSE 'TABLE'
        END as return_type,
        o.create_date
      FROM sys.objects o
      INNER JOIN sys.schemas s ON o.schema_id = s.schema_id
      LEFT JOIN sys.sql_modules m ON o.object_id = m.object_id
      LEFT JOIN sys.parameters r ON o.object_id = r.object_id AND r.parameter_id = 0
      WHERE ${typeFilter} ${nameFilter}
        AND o.is_ms_shipped = 0
      ORDER BY o.type_desc, o.name
    `;

    const funcResult = await executeQuery<FunctionRow>(funcQuery);

    if (funcResult.recordset.length === 0) {
      return args.name_filter
        ? `No functions found matching '${args.name_filter}'.`
        : 'No user-defined functions found in this database.';
    }

    // Get parameters if requested
    let paramMap = new Map<string, ParamRow[]>();
    if (includeParams) {
      const paramQuery = `
        SELECT TOP 500
          OBJECT_NAME(p.object_id) as function_name,
          p.name as parameter_name,
          TYPE_NAME(p.user_type_id) as data_type,
          p.max_length,
          p.is_output
        FROM sys.parameters p
        INNER JOIN sys.objects o ON p.object_id = o.object_id
        WHERE o.type IN ('FN', 'IF', 'TF', 'AF')
          AND o.is_ms_shipped = 0
          AND p.parameter_id > 0
        ORDER BY OBJECT_NAME(p.object_id), p.parameter_id
      `;

      const paramResult = await executeQuery<ParamRow>(paramQuery);

      for (const param of paramResult.recordset) {
        const existing = paramMap.get(param.function_name) || [];
        existing.push(param);
        paramMap.set(param.function_name, existing);
      }
    }

    // Format output
    const lines: string[] = [];
    lines.push(`User-Defined Functions (${funcResult.recordset.length} found):`);
    lines.push('â•'.repeat(60));

    // Group by type
    let currentType = '';
    for (const fn of funcResult.recordset) {
      if (fn.function_type !== currentType) {
        currentType = fn.function_type;
        lines.push('');
        lines.push(`â”€â”€ ${currentType} â”€â”€`);
      }

      const returnInfo = fn.return_type ? ` â†’ ${fn.return_type}` : '';
      lines.push(`  [${fn.schema_name}.${fn.function_name}]${returnInfo}`);

      if (includeParams) {
        const params = paramMap.get(fn.function_name) || [];
        if (params.length > 0) {
          const paramList = params.map(p => `${p.parameter_name} ${p.data_type}`).join(', ');
          lines.push(`    (${paramList})`);
        }
      }
    }

    return lines.join('\n');
  } catch (error) {
    return `Error getting functions: ${formatSqlError(error)}`;
  }
}

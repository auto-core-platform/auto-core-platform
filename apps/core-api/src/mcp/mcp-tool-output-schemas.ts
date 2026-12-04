import type { McpToolName } from './mcp.constants.js';
import type { z } from 'zod';
import { mcpCustomerVehicleOutputSchemas } from './mcp-tool-output-schemas.customers-vehicles.js';
import { mcpWorkshopOutputSchemas } from './mcp-tool-output-schemas.workshop.js';
import { mcpPartsStockOutputSchemas } from './mcp-tool-output-schemas.parts-stock.js';
import { mcpFinanceOutputSchemas } from './mcp-tool-output-schemas.finance.js';
import { mcpPlatformOutputSchemas } from './mcp-tool-output-schemas.platform.js';
import { mcpWriteToolOutputSchemas } from './mcp-tool-output-schemas.writes.js';

/** Output schemas for the MCP tools (AUT-427), composed from the domain modules. */
export const mcpToolOutputSchemas = {
  ...mcpCustomerVehicleOutputSchemas,
  ...mcpWorkshopOutputSchemas,
  ...mcpPartsStockOutputSchemas,
  ...mcpFinanceOutputSchemas,
  ...mcpPlatformOutputSchemas,
  ...mcpWriteToolOutputSchemas,
} satisfies Record<McpToolName, z.ZodType>;

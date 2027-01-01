import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  MCP_SERVER_IMPLEMENTATION,
  MCP_SERVER_INSTRUCTIONS,
} from './mcp.constants.js';
import { MCP_TOOL_NAMES_WITH_WAVE2 } from './mcp-read-wave2-catalog.js';
import type { McpToolNameWithWave2 } from './mcp-read-wave2-catalog.js';
import type { McpToolHandlerWave2Wrapper } from './mcp-tool-handler.wave2-wrapper.js';
import { MCP_TOOL_DESCRIPTIONS_WITH_WAVE2 } from './mcp-tool-descriptions.merged.wave2.js';
import { mcpToolOutputSchemasWithWave2 as mcpToolOutputSchemas } from './mcp-tool-output-schemas.merged.wave2.js';
import {
  MCP_REGISTERED_TOOL_INPUT_SCHEMAS,
  type McpServerSessionContext,
} from './mcp-server.factory.js';
import type { McpComplianceReadToolName } from './mcp-read-tool-catalog.aut605.js';
import type { McpWave2ReadToolName } from './mcp-read-wave2-catalog.js';
import * as complianceSchemas from './mcp-tool-schemas.compliance-reads.js';
import * as wave2Schemas from './mcp-read-wave2-schemas.js';
import type { z } from 'zod';
import { toStrictMcpInputSchema } from './mcp-strict-input-schema.js';
import { createMcpToolCallback } from './mcp-tool-callback.js';

type McpRegisterToolInputSchema = z.ZodTypeAny | Record<string, z.ZodTypeAny>;

const COMPLIANCE_REGISTERED_INPUT_SCHEMAS: Record<
  McpComplianceReadToolName,
  McpRegisterToolInputSchema
> = {
  check_contact_permission:
    complianceSchemas.checkContactPermissionInputSchema.shape,
  list_gewaehrleistung_due:
    complianceSchemas.listGewaehrleistungDueInputSchema.shape,
  list_tyre_sets: complianceSchemas.listTyreSetsInputSchema.shape,
  list_warranty_claims: complianceSchemas.listWarrantyClaimsInputSchema.shape,
};

const WAVE2_REGISTERED_INPUT_SCHEMAS: Record<
  McpWave2ReadToolName,
  McpRegisterToolInputSchema
> = {
  list_loaner_bookings: wave2Schemas.listLoanerBookingsInputSchema.shape,
  list_estimates: wave2Schemas.listEstimatesInputSchema.shape,
  get_estimate: wave2Schemas.getEstimateInputSchema.shape,
  list_estimate_lines: wave2Schemas.listEstimateLinesInputSchema.shape,
  list_order_communications:
    wave2Schemas.listOrderCommunicationsInputSchema.shape,
  get_check_in: wave2Schemas.getCheckInInputSchema.shape,
  get_staff_availability: wave2Schemas.getStaffAvailabilityInputSchema.shape,
};

const REGISTERED_TOOL_INPUT_SCHEMAS: Record<
  McpToolNameWithWave2,
  McpRegisterToolInputSchema
> = {
  ...MCP_REGISTERED_TOOL_INPUT_SCHEMAS,
  ...COMPLIANCE_REGISTERED_INPUT_SCHEMAS,
  ...WAVE2_REGISTERED_INPUT_SCHEMAS,
};

export type { McpServerSessionContext };

export function createMcpServerWithWave2Reads(
  toolHandler: Pick<McpToolHandlerWave2Wrapper, 'executeTool'>,
  session: McpServerSessionContext,
): McpServer {
  const server = new McpServer(MCP_SERVER_IMPLEMENTATION, {
    capabilities: { tools: {} },
    instructions: MCP_SERVER_INSTRUCTIONS,
  });

  for (const toolName of MCP_TOOL_NAMES_WITH_WAVE2) {
    server.registerTool(
      toolName,
      {
        description: MCP_TOOL_DESCRIPTIONS_WITH_WAVE2[toolName],
        inputSchema: toStrictMcpInputSchema(
          REGISTERED_TOOL_INPUT_SCHEMAS[toolName],
        ),
        outputSchema: mcpToolOutputSchemas[toolName],
      },
      createMcpToolCallback(toolName, session, (name, args, context) =>
        toolHandler.executeTool(name, args, context),
      ),
    );
  }

  return server;
}

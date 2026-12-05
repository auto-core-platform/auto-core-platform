import type { McpWriteExecutionName } from './mcp-write-pipeline.types.js';

/** Write tools that are always held at PROPOSE even when policy says AUTO. */
export const MCP_WRITE_TIER_PROPOSE_CLAMP_TOOLS: ReadonlySet<McpWriteExecutionName> =
  new Set<McpWriteExecutionName>([
    'propose_line_item',
    'propose_registration_intake',
    'propose_workshop_booking',
    'propose_purchase_order',
    'propose_workshop_order_completion',
    'propose_invoice_draft_from_order',
    'propose_estimate_send',
    'propose_mechanic_finding',
    'public_api_appointment',
  ]);

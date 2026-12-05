import { MCP_WRITE_TOOL_NAMES } from './mcp.constants.js';
import type { McpWriteToolName } from './mcp.constants.js';
import { MCP_TOOL_DESCRIPTIONS } from './mcp-tool-descriptions.js';

const DRY_RUN_HINT =
  ' Optional dry_run: true previews policy and effects without writing. | DE: Optional dry_run: true zeigt nur Vorschau ohne Schreiben.';

function withDryRunHint(description: string): string {
  return description + DRY_RUN_HINT;
}

/** Write tool descriptions: the base text (EN | DE) plus the dry_run hint. */
export const MCP_WRITE_TOOL_DESCRIPTIONS_WITH_DRY_RUN = Object.fromEntries(
  MCP_WRITE_TOOL_NAMES.map((toolName) => [
    toolName,
    withDryRunHint(MCP_TOOL_DESCRIPTIONS[toolName]),
  ]),
) as Record<McpWriteToolName, string>;

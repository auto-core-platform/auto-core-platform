import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MCP_WRITE_POLICY_ACTION_TYPES } from '../agent-policy/agent-policy.constants.js';
import { MCP_WRITE_TOOL_NAMES } from './mcp.constants.js';
import { MCP_TOOL_NAMES_WITH_WAVE2 } from './mcp-read-wave2-catalog.js';
import { mcpComplianceReadInputSchemas } from './mcp-tool-schemas.compliance-reads.js';
import { mcpWave2ReadInputSchemas } from './mcp-read-wave2-schemas.js';
import {
  mcpToolInputSchemas,
  mcpWriteToolInputSchemas,
} from './mcp-tool-schemas.js';
import { mcpToolOutputSchemasWithWave2 } from './mcp-tool-output-schemas.merged.wave2.js';
import { MCP_TOOL_DESCRIPTIONS_WITH_WAVE2 } from './mcp-tool-descriptions.merged.wave2.js';
import { MCP_WRITE_POLICY_ACTION_TYPES_AUT596 } from './mcp-write-policy-action-types.aut596.js';
import { MCP_WRITE_POLICY_ACTION_TYPES_AUT598 } from './mcp-write-policy-action-types.aut598.js';
import {
  DRY_RUN_MINIMAL_INPUTS,
  parseRegisteredInput,
} from './mcp-write-dry-run.contract.spec.support.js';
import { readMarkdownTableNames } from './mcp-agent-instructions-wave2.spec.support.js';

const agentsMarkdown = readFileSync(
  new URL('./AGENTS.md', import.meta.url),
  'utf8',
);
const serverSpecMarkdown = readFileSync(
  new URL(
    '../../../../docs/internal/02-Feature-Specs/Platform/mcp-server.md',
    import.meta.url,
  ),
  'utf8',
);

const inputSchemas: Record<string, unknown> = {
  ...mcpToolInputSchemas,
  ...mcpComplianceReadInputSchemas,
  ...mcpWave2ReadInputSchemas,
  ...mcpWriteToolInputSchemas,
};
const policyActionTypes: Record<string, string | undefined> = {
  ...MCP_WRITE_POLICY_ACTION_TYPES,
  ...MCP_WRITE_POLICY_ACTION_TYPES_AUT596,
  ...MCP_WRITE_POLICY_ACTION_TYPES_AUT598,
};

const DESCRIPTION_LANGUAGE_SPLIT = ' | DE: ';

function hasEnglishAndGerman(description: string | undefined): boolean {
  const [english, german] = (description ?? '').split(
    DESCRIPTION_LANGUAGE_SPLIT,
  );
  return (
    (english?.trim().length ?? 0) >= 10 && (german?.trim().length ?? 0) >= 10
  );
}

function markdownRow(markdown: string, heading: RegExp, tool: string): string {
  const start = markdown.search(heading);
  const section = markdown.slice(start).split(/\n## /)[1]
    ? markdown.slice(start)
    : '';
  return (
    section.split('\n').find((line) => line.startsWith(`| \`${tool}\` |`)) ?? ''
  );
}

function findCoverageGaps(
  tools: readonly string[],
  writeTools: readonly string[],
  docs: { agentsJobTools: Set<string>; serverSpecTools: Set<string> },
): string[] {
  const writeToolSet = new Set(writeTools);
  const gaps: string[] = [];
  for (const tool of tools) {
    if (!inputSchemas[tool]) gaps.push(`${tool}: no input schema`);
    if (
      !mcpToolOutputSchemasWithWave2[
        tool as keyof typeof mcpToolOutputSchemasWithWave2
      ]
    ) {
      gaps.push(`${tool}: no output schema`);
    }
    if (
      !hasEnglishAndGerman(
        MCP_TOOL_DESCRIPTIONS_WITH_WAVE2[
          tool as keyof typeof MCP_TOOL_DESCRIPTIONS_WITH_WAVE2
        ],
      )
    ) {
      gaps.push(`${tool}: description is not DE and EN`);
    }
    if (!docs.agentsJobTools.has(tool))
      gaps.push(`${tool}: no AGENTS.md job section row`);
    if (!docs.serverSpecTools.has(tool))
      gaps.push(`${tool}: no mcp-server.md row`);
    if (writeToolSet.has(tool) && !policyActionTypes[tool]) {
      gaps.push(`${tool}: no policy action type`);
    }
  }
  return gaps;
}

describe('MCP docs and coverage contract (AUT-616)', () => {
  const docs = {
    agentsJobTools: new Set(
      readMarkdownTableNames(
        agentsMarkdown,
        /^## Jobs by shop task\s*$/m,
        'Jobs by shop task',
      ),
    ),
    serverSpecTools: new Set(
      readMarkdownTableNames(
        serverSpecMarkdown,
        /^## Tool reference\s*$/m,
        'Tool reference',
      ),
    ),
  };

  it('has no registered tool without schemas, DE+EN description, or docs', () => {
    expect(
      findCoverageGaps(MCP_TOOL_NAMES_WITH_WAVE2, MCP_WRITE_TOOL_NAMES, docs),
    ).toEqual([]);
  });

  it('lists only registered tools in the AGENTS.md jobs and the mcp-server.md reference', () => {
    const registered = new Set<string>(MCP_TOOL_NAMES_WITH_WAVE2);
    expect(
      [...docs.agentsJobTools].filter((tool) => !registered.has(tool)),
    ).toEqual([]);
    expect(
      [...docs.serverSpecTools].filter((tool) => !registered.has(tool)),
    ).toEqual([]);
  });

  it.each([...MCP_WRITE_TOOL_NAMES])(
    '%s has dry_run and a documented policy action type',
    (tool) => {
      expect(
        parseRegisteredInput(tool, {
          ...(DRY_RUN_MINIMAL_INPUTS[tool] ?? {}),
          dry_run: true,
        }),
      ).toMatchObject({
        dry_run: true,
      });
      const actionType = policyActionTypes[tool];
      expect(actionType).toEqual(expect.any(String));
      expect(
        markdownRow(serverSpecMarkdown, /^## Tool reference\s*$/m, tool),
      ).toContain(`\`${actionType}\``);
    },
  );

  it('reports a new tool that lacks schemas and docs', () => {
    expect(
      findCoverageGaps(['brand_new_tool'], ['brand_new_tool'], {
        agentsJobTools: new Set(),
        serverSpecTools: new Set(),
      }),
    ).toEqual([
      'brand_new_tool: no input schema',
      'brand_new_tool: no output schema',
      'brand_new_tool: description is not DE and EN',
      'brand_new_tool: no AGENTS.md job section row',
      'brand_new_tool: no mcp-server.md row',
      'brand_new_tool: no policy action type',
    ]);
  });

  it('requires a German and an English part in every description', () => {
    expect(hasEnglishAndGerman('Only English text here')).toBe(false);
    expect(
      hasEnglishAndGerman('English text here | DE: Deutscher Text hier'),
    ).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getEntityHistoryInputSchema } from '../mcp/mcp-tool-schemas.js';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === 'prisma' ? [] : sourceFiles(path);
    }
    return /\.ts$/.test(name) && !/\.(spec|e2e-spec)\.ts$/.test(name)
      ? [path]
      : [];
  });
}

/**
 * Type literals that services hand to the audit log: property forms (`entityType: 'X'`), `*ENTITY*` constants
 * (`WARRANTY_CLAIM_ENTITY_TYPE = 'X'`) and a literal passed to a `record(tx, 'X', …)` helper. Files are
 * scanned when they write audit rows or define such a constant.
 */
function writtenAuditTypes(): Map<string, string> {
  const found = new Map<string, string>();
  const patterns = [
    /(?:entity_type|entityType|targetEntityType)\s*[:=]\s*'([A-Z][A-Za-z_]+)'/g,
    /\b[A-Z][A-Z_]*_ENTITY(?:_TYPE)?\s*=\s*'([A-Z][A-Za-z_]+)'/g,
    /\bwriteEntityAudit\(\s*(?:[^,]+,\s*){4}'([A-Z][A-Za-z]+)'/g,
    /\brecord\(\s*\w+,\s*'([A-Z][A-Za-z]+)'/g,
  ];
  for (const file of sourceFiles(SRC)) {
    const text = readFileSync(file, 'utf8');
    if (
      !/auditLog\.create|recordTenantMutation|writeEntityAudit|[A-Z][A-Z_]*_ENTITY(?:_TYPE)?\s*=\s*'/.test(
        text,
      )
    ) {
      continue;
    }
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) {
        found.set(match[1], file.slice(SRC.length));
      }
    }
  }
  return found;
}

// Import-job entity types and the platform-wide tenant audit are not tenant entity history.
const NOT_ENTITY_HISTORY = new Set(['Tenant', 'SUPPLIER_PRICE_LIST']);

describe('audit entity types known to get_entity_history (AUT-2621)', () => {
  it('accepts every entity type that a service writes to the audit log', () => {
    const written = writtenAuditTypes();
    expect(written.size).toBeGreaterThan(10);
    const rejected = [...written]
      .filter(([type]) => !NOT_ENTITY_HISTORY.has(type))
      .filter(
        ([type]) =>
          !getEntityHistoryInputSchema.safeParse({
            entity_type: type,
            entity_id: 'id-1',
          }).success,
      )
      .map(([type, file]) => `${type} (${file})`);
    expect(rejected).toEqual([]);
  });
});

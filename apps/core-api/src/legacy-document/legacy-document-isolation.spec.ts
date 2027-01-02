import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const srcDir = join(import.meta.dirname, '..');

/** Modules that number, list, export or total ACP invoices and revenue. */
const ISOLATED_DIRS = [
  'invoices',
  'credit-notes',
  'finance',
  'reports',
  'dashboard-realtime',
  'settlement',
  'sales',
  'workshop',
  'mcp',
  'search',
];

const FORBIDDEN =
  /legacy_documents|legacy_document_lines|\.legacyDocument\b|LegacyDocument(?!Title)/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return sourceFiles(path);
    }
    return /\.ts$/.test(name) && !name.endsWith('.spec.ts') ? [path] : [];
  });
}

describe('legacy documents stay out of invoice, numbering, export and KPI code', () => {
  it.each(ISOLATED_DIRS)('%s never reads legacy documents', (dir) => {
    for (const file of sourceFiles(join(srcDir, dir))) {
      expect({
        file,
        match: FORBIDDEN.test(readFileSync(file, 'utf8')),
      }).toEqual({ file, match: false });
    }
  });
});

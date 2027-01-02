import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  MIGRATION_CSV_FILE_SPECS,
  columnsForHeaders,
  expectedHeadersForFile,
} from './migration-csv-dictionary.js';
import { serializeCsv } from './csv-parse.util.js';
import { legacyDocRecord } from './legacy-document-import.fixture.js';
import { validateMigrationCsvFile } from './migration-csv-file.validation.js';
import { sha256Buffer } from './migration-csv-parse.util.js';
import type { MigrationValidationIssue } from './migration-manifest.types.js';

const specDir = join(
  process.cwd(),
  '../../docs/internal/02-Feature-Specs/Platform',
);

function columnNamesFromSpecTable(
  markdown: string,
  fileName: string,
): string[] {
  const markers = [`## \`${fileName}\``, `## Exact \`${fileName}\` dictionary`];
  let section: string | undefined;
  for (const marker of markers) {
    section = markdown.split(marker)[1];
    if (section) {
      break;
    }
  }
  if (!section) {
    throw new Error(`section for ${fileName} not found`);
  }
  const lines = section.split('\n');
  const columns: string[] = [];
  for (const line of lines) {
    if (line.startsWith('### ') || line.startsWith('## ')) {
      if (columns.length > 0) {
        break;
      }
      continue;
    }
    const match = /^\| ([a-z_0-9]+) \|/.exec(line);
    if (!match) {
      continue;
    }
    const name = match[1];
    if (name === 'Column' || name === 'Property' || name === 'Type') {
      continue;
    }
    columns.push(name);
  }
  return columns;
}

describe('migration-csv-dictionary vs normative specs', () => {
  it('tyre_sets.csv columns match migration-csv-tyres.md order', () => {
    const md = readFileSync(join(specDir, 'migration-csv-tyres.md'), 'utf8');
    const expected = columnNamesFromSpecTable(md, 'tyre_sets.csv');
    expect(expectedHeadersForFile('tyre_sets.csv')).toEqual(expected);
  });

  it('open order files match migration-csv-open-orders.md order', () => {
    const md = readFileSync(
      join(specDir, 'migration-csv-open-orders.md'),
      'utf8',
    );
    for (const fileName of [
      'open_orders.csv',
      'open_order_tasks.csv',
      'open_order_lines.csv',
    ] as const) {
      const expected = columnNamesFromSpecTable(md, fileName);
      expect(expectedHeadersForFile(fileName)).toEqual(expected);
    }
  });

  it('history files match migration-csv-history.md order', () => {
    const md = readFileSync(join(specDir, 'migration-csv-history.md'), 'utf8');
    for (const fileName of [
      'legacy_documents.csv',
      'legacy_document_lines.csv',
      'open_items.csv',
    ] as const) {
      const expected = columnNamesFromSpecTable(md, fileName);
      expect(expectedHeadersForFile(fileName)).toEqual(expected);
    }
  });

  it('legacy_document_lines includes EXTERNAL_SERVICE', () => {
    const lineType = MIGRATION_CSV_FILE_SPECS[
      'legacy_document_lines.csv'
    ].columns.find((column) => column.name === 'line_type');
    expect(lineType?.enumValues).toContain('EXTERNAL_SERVICE');
  });
});

describe('legacy_documents.csv due_date column (AUT-4370)', () => {
  const headers = expectedHeadersForFile('legacy_documents.csv');
  const validate = (columns: string[], cells: Record<string, string> = {}) => {
    const record: Record<string, string> = {
      ...legacyDocRecord(),
      ...cells,
    };
    const csv = Buffer.from(
      serializeCsv(columns, [columns.map((h) => record[h] ?? '')], ','),
      'utf8',
    );
    const issues: MigrationValidationIssue[] = [];
    validateMigrationCsvFile(
      'legacy_documents.csv',
      csv,
      {
        name: 'legacy_documents.csv',
        sha256: sha256Buffer(csv),
        row_count: 1,
      },
      issues,
    );
    return issues;
  };
  const withoutColumn = headers.filter((h) => h !== 'due_date');

  it('accepts a file with and without the column', () => {
    expect(validate(headers, { due_date: '2026-10-14' })).toEqual([]);
    expect(validate(headers, { due_date: '' })).toEqual([]);
    expect(validate(withoutColumn)).toEqual([]);
  });

  it('checks the value as a date and the column position', () => {
    expect(validate(headers, { due_date: '14.10.2026' })).toEqual([
      expect.objectContaining({ field: 'due_date' }),
    ]);
    expect(validate([...withoutColumn, 'due_date'])).not.toEqual([]);
  });
});

describe('customers.csv phone columns per kind (AUT-4905)', () => {
  const headers = expectedHeadersForFile('customers.csv');
  const kinds = ['phone_mobile', 'phone_home', 'phone_work', 'phone_other'];
  const names = (of: string[]) =>
    columnsForHeaders('customers.csv', of).map((column) => column.name);

  it('follow phone in the order of the spec', () => {
    const md = readFileSync(join(specDir, 'migration-csv-format.md'), 'utf8');
    const section = md.split('### `customers.csv`')[1].split('\n### ')[0];
    const documented = [...section.matchAll(/^\| ([a-z_]+) \|/gm)].map(
      (match) => match[1],
    );
    expect(headers).toEqual(documented);
    const first = headers.indexOf('phone') + 1;
    expect(headers.slice(first, first + 4)).toEqual(kinds);
  });

  it('may be left out together or one by one', () => {
    const without = headers.filter((name) => !kinds.includes(name));
    const onlyWork = headers.filter(
      (name) => name === 'phone_work' || !kinds.includes(name),
    );
    expect(names(headers)).toEqual(headers);
    expect(names(without)).toEqual(without);
    expect(names(onlyWork)).toEqual(onlyWork);
  });

  it('accept the published file without the columns', () => {
    const csv = readFileSync(
      join(process.cwd(), 'test/fixtures/migration-csv-v1/customers.csv'),
    );
    const issues: MigrationValidationIssue[] = [];
    validateMigrationCsvFile(
      'customers.csv',
      csv,
      { name: 'customers.csv', sha256: sha256Buffer(csv), row_count: 8 },
      issues,
    );
    expect(issues.filter((issue) => /COLUMN|HEADER/.test(issue.code))).toEqual(
      [],
    );
  });
});

describe('legacy_documents.csv corrected_doc_no column (AUT-4371)', () => {
  const headers = expectedHeadersForFile('legacy_documents.csv');
  const names = (of: string[]) =>
    columnsForHeaders('legacy_documents.csv', of).map((column) => column.name);

  it('may be left out, and stands last when present', () => {
    const without = headers.filter((h) => h !== 'corrected_doc_no');
    expect(headers.at(-1)).toBe('corrected_doc_no');
    expect(names(headers)).toEqual(headers);
    expect(names(without)).toEqual(without);
  });
});

describe('vehicles.csv model year (AUT-4306)', () => {
  const codes = (year: string) => {
    const headers = expectedHeadersForFile('vehicles.csv');
    const cells: Record<string, string> = {
      external_id: 'V-1',
      make: 'Make',
      model: 'Model',
      year,
    };
    const buffer = Buffer.from(
      `${headers.join(',')}\r\n${headers.map((h) => cells[h] ?? '').join(',')}\r\n`,
    );
    const issues: MigrationValidationIssue[] = [];
    validateMigrationCsvFile(
      'vehicles.csv',
      buffer,
      { name: 'vehicles.csv', row_count: 1, sha256: sha256Buffer(buffer) },
      issues,
    );
    return issues.map((issue) => issue.code);
  };

  it('accepts an empty year and still rejects an invalid one', () => {
    expect(codes('')).toEqual([]);
    expect(codes('18')).not.toEqual([]);
    expect(codes('2150')).not.toEqual([]);
  });
});

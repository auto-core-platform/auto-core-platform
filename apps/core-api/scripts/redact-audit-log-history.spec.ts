import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  parseRedactionArgv,
  planRowRedaction,
} from './redact-audit-log-history.js';

const argv = (...args: string[]) => ['node', 'script', ...args];

describe('parseRedactionArgv (AUT-2666)', () => {
  it('defaults to a dry run and needs a tenant', () => {
    expect(parseRedactionArgv(argv('--tenant', 't-1'), {})).toEqual({
      tenantId: 't-1',
      execute: false,
      operator: null,
    });
    expect(() => parseRedactionArgv(argv(), {})).toThrow(/--tenant/);
  });

  it('--execute needs an operator id and the tenant confirmation', () => {
    const args = argv('--tenant', 't-1', '--execute');
    expect(() => parseRedactionArgv(args, {})).toThrow(/--operator/);
    expect(() =>
      parseRedactionArgv([...args, '--operator', 'ops-1'], {}),
    ).toThrow(/AUDIT_REDACTION_CONFIRM/);
    expect(
      parseRedactionArgv([...args, '--operator', 'ops-1'], {
        AUDIT_REDACTION_CONFIRM: 't-1',
      }),
    ).toEqual({ tenantId: 't-1', execute: true, operator: 'ops-1' });
  });

  it('rejects unknown flags, both modes and operators that are not ids', () => {
    expect(() => parseRedactionArgv(argv('--tenant', 't-1', '--x'), {})).toThrow(
      /Unknown argument/,
    );
    expect(() =>
      parseRedactionArgv(argv('--tenant', 't-1', '--execute', '--dry-run'), {}),
    ).toThrow(/either/);
    expect(() =>
      parseRedactionArgv(argv('--tenant', 't-1', '--operator', 'a@b.at'), {}),
    ).toThrow(/--operator/);
  });
});

describe('planRowRedaction (AUT-2666)', () => {
  it('replaces personal values by the marker and drops the label', () => {
    const plan = planRowRedaction({
      entity_type: 'Customer',
      entity_label: 'Max Muster',
      before: { last_name: 'Muster', type: 'PRIVATE' },
      after: null,
      diff: { last_name: { before: 'Muster', after: 'Neu' } },
    });
    expect(plan).toEqual({
      entity_label: null,
      before: { last_name: '[OMITTED]', type: 'PRIVATE' },
      diff: { last_name: { before: '[OMITTED]', after: '[OMITTED]' } },
    });
  });

  it('leaves clean rows and full-row entity types alone', () => {
    expect(
      planRowRedaction({
        entity_type: 'Customer',
        entity_label: null,
        before: null,
        after: { last_name: '[OMITTED]' },
        diff: null,
      }),
    ).toBeNull();
    expect(
      planRowRedaction({
        entity_type: 'Vehicle',
        entity_label: 'W-1',
        before: null,
        after: { plate: 'W-1' },
        diff: null,
      }),
    ).toBeNull();
  });
});

describe('the script is a one-off tool (AUT-2666 anti-criteria)', () => {
  const source = readFileSync(
    resolve(import.meta.dirname, 'redact-audit-log-history.ts'),
    'utf8',
  );

  it('never deletes audit rows', () => {
    expect(source).not.toMatch(/DELETE\s+FROM\s+"?audit_logs"?/i);
    expect(source).not.toMatch(/auditLog\s*\.\s*delete/i);
  });

  it('is not reachable from the application: no import, no cron, no route', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (path.endsWith('.ts')) files.push(path);
      }
    };
    walk(resolve(import.meta.dirname, '../src'));
    const offenders = files.filter((file) =>
      /redact-audit-log-history|redactAuditHistory/.test(
        readFileSync(file, 'utf8'),
      ),
    );
    expect(offenders).toEqual([]);
    expect(source).not.toMatch(/@Cron|@Controller|@Get|@Post|@Injectable/);
  });
});

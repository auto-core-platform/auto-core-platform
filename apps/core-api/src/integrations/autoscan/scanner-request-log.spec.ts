import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { Prisma } from '@prisma/client';
import { outcomeForScannerStatus } from './scanner-request-log.service.js';

describe('scanner request log', () => {
  it('has no body, payload or secret column', () => {
    const fields = Object.keys(Prisma.ScannerRequestLogScalarFieldEnum);
    expect(
      fields.filter((f) =>
        /body|payload|xml|secret|token|key|header|request$|response/i.test(f),
      ),
    ).toEqual([]);
    expect(fields).toEqual(
      expect.arrayContaining([
        'operation',
        'scanner_installation_id',
        'user_link_id',
        'site_id',
        'outcome',
        'status_code',
        'latency_ms',
      ]),
    );
  });

  it('keeps the writer free of bodies, headers and secrets', () => {
    const source = readFileSync(
      new URL('./scanner-request-log.service.ts', import.meta.url),
      'utf8',
    );
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(code).not.toMatch(
      /\.body|headers|authorization|accessKey|authenticationToken|secret/i,
    );
  });

  it.each([
    [200, null, 'EXECUTED'],
    [200, 'SCANNER_MODULE_DISABLED', 'REFUSED'],
    [401, 'unauthorized', 'REFUSED'],
    [429, 'rate_limited', 'REFUSED'],
    [500, null, 'FAILED'],
  ])('maps %s / %s to %s', (status, reason, outcome) => {
    expect(outcomeForScannerStatus(status, reason)).toBe(outcome);
  });
});

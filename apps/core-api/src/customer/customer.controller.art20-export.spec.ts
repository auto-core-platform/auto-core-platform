import { describe, expect, it } from 'vitest';
import { buildArt20ExportFilename } from './customer.controller.js';

describe('buildArt20ExportFilename', () => {
  it('uses customer ID and date', () => {
    expect(
      buildArt20ExportFilename(
        '0b1c2d3e-aaaa-bbbb-cccc-123456789abc',
        new Date('2026-12-14T23:30:00.000Z'),
      ),
    ).toBe('art20-export-0b1c2d3e-aaaa-bbbb-cccc-123456789abc-2026-12-14.json');
  });

  it('never carries names or contact data', () => {
    const name = buildArt20ExportFilename(
      'cust-1 "max@example.com"\r\nMustermann',
      new Date('2026-12-14T10:00:00.000Z'),
    );
    expect(name).toMatch(/^[A-Za-z0-9.-]+$/);
    expect(name).not.toContain('@');
  });
});

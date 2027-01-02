import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditLogAction } from '@prisma/client';
import { ImportAuditWriter } from './import-audit.writer.js';

describe('ImportAuditWriter field policy (AUT-2667)', () => {
  const create = vi.fn().mockResolvedValue({});
  const writer = new ImportAuditWriter({
    getAuthenticatedUser: () => ({ email: 'a@example.com', role: 'ADMIN' }),
  } as never);

  beforeEach(() => {
    create.mockClear();
  });

  it('writes vendor imports without names or contacts', async () => {
    await writer.writeEntityAudit(
      { auditLog: { create } } as never,
      'tenant-1',
      'user-1',
      'job-1',
      'Vendor',
      'vend-1',
      AuditLogAction.UPDATE,
      { name: 'Alt GmbH', iban: 'AT611904300234573201', is_active: true },
      { name: 'Neu GmbH', iban: 'AT021100000000000001', is_active: false },
    );

    const { data } = create.mock.calls[0][0];
    expect(data.after).toEqual({
      name: '[OMITTED]',
      iban: 'AT02************0001',
      is_active: false,
      importJobId: 'job-1',
    });
    expect(data.diff.is_active).toEqual({ before: true, after: false });
    expect(JSON.stringify(data)).not.toMatch(/GmbH|AT021100000000000001/);
  });

  it('keeps explicit full-row models unchanged', async () => {
    await writer.writeEntityAudit(
      { auditLog: { create } } as never,
      'tenant-1',
      'user-1',
      'job-1',
      'Brand',
      'b-1',
      AuditLogAction.CREATE,
      null,
      { name: 'Audi' },
    );
    expect(create.mock.calls[0][0].data.after).toEqual({
      name: 'Audi',
      importJobId: 'job-1',
    });
  });
});

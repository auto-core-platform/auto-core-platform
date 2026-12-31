import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { CollectiveInvoiceService } from './collective-invoice.service.js';
import { loadCollectiveSource } from './collective-invoice-source.js';
import { d, SCOPE, sourceDb } from './collective-source.spec.support.js';

const issued = {
  id: 'invoice-1',
  invoice_number: 'RE-2026-0042',
  date: new Date('2026-12-01T12:00:00.000Z'),
  due_date: new Date('2026-12-15T12:00:00.000Z'),
  total_gross: d('60.00'),
};

const answer = {
  id: 'invoice-1',
  invoice_number: 'RE-2026-0042',
  date: '2026-12-01',
  due_date: '2026-12-15',
  total_gross: '60.00',
};

const databaseError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError(code, {
    code,
    clientVersion: '7.0.0',
  });

/** `$transaction` stands for the whole issue; its body has its own spec. */
async function setup() {
  const resolves = (value: unknown) =>
    jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue(value);
  const source = sourceDb();
  const prisma = {
    ...source,
    $transaction: resolves(issued),
    invoice: { findFirst: resolves(null) },
    user: {
      findFirst: resolves({ id: 'user-1' }),
      findUnique: resolves({ id: 'user-1' }),
    },
    tenantMember: { findFirst: resolves({ user_id: 'user-1' }) },
  };
  const service = new CollectiveInvoiceService(
    prisma as never,
    {
      getTenantId: resolves('tenant-1'),
      getAuthenticatedUser: () => ({
        userId: 'firebase-1',
        tenantId: 'tenant-1',
        role: 'ACCOUNTING',
      }),
    } as never,
    { listAuthorizedSiteIds: resolves(['site-1']) } as never,
    {} as never,
  );
  const { parts } = await loadCollectiveSource(source as never, SCOPE);
  const [{ fingerprint }] = parts;
  const { tenantId: _tenantId, ...scope } = SCOPE;
  return {
    prisma,
    fingerprint,
    service,
    issue: (change: object = {}, key = 'key-1') =>
      service.issue({ ...scope, fingerprint, ...change }, key),
  };
}

const refusal = (code: string) => ({ response: { code } });

describe('CollectiveInvoiceService (AUT-4537)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('answers with the issued invoice', async () => {
    const { prisma, issue } = await setup();
    await expect(issue()).resolves.toEqual(answer);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('refuses an empty key and a foreign site', async () => {
    const { prisma, issue, service } = await setup();
    await expect(issue({}, ' ')).rejects.toMatchObject(
      refusal('IDEMPOTENCY_KEY_REQUIRED'),
    );
    await expect(issue({ siteId: 'site-2' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      service.preview({
        recipientCustomerId: 'customer-1',
        siteId: 'site-2',
        month: '2026-11',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a stale preview before it takes any lock', async () => {
    const { prisma, issue } = await setup();
    await expect(issue({ fingerprint: '0'.repeat(64) })).rejects.toMatchObject(
      refusal('COLLECTIVE_PREVIEW_STALE'),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a key of an invoice that is not this one', async () => {
    const { prisma, issue } = await setup();
    prisma.invoice.findFirst.mockResolvedValue({
      ...issued,
      site_id: 'site-1',
      snapshot: { schema_version: 2 },
    });
    await expect(issue()).rejects.toMatchObject(
      refusal('IDEMPOTENCY_KEY_REUSED'),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('hides an invoice of a site the user may not see', async () => {
    const { prisma, issue } = await setup();
    prisma.invoice.findFirst.mockResolvedValue({
      ...issued,
      site_id: 'site-2',
      snapshot: null,
    });
    await expect(issue()).rejects.toBeInstanceOf(NotFoundException);
  });

  it('looks for the invoice again when the answer of the commit was lost', async () => {
    const { prisma, issue } = await setup();
    prisma.$transaction.mockRejectedValue(new Error('connection lost'));
    await expect(issue()).rejects.toThrow('connection lost');
    expect(prisma.invoice.findFirst).toHaveBeenCalledTimes(2);
  });

  it('reports a delivery that was billed meanwhile as stale', async () => {
    const { prisma, issue } = await setup();
    prisma.$transaction.mockRejectedValue(databaseError('P2002'));
    await expect(issue()).rejects.toMatchObject(
      refusal('COLLECTIVE_PREVIEW_STALE'),
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('answers with its own code after three deadlocks', async () => {
    const { prisma, issue } = await setup();
    prisma.$transaction.mockRejectedValue(databaseError('P2034'));
    await expect(issue()).rejects.toMatchObject(
      refusal('COLLECTIVE_INVOICE_CONCURRENT'),
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
  });

  it('starts no new attempt after the total time limit', async () => {
    const { prisma, issue } = await setup();
    const start = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
    prisma.$transaction.mockImplementation(async () => {
      clock.mockReturnValue(start + 40_001);
      throw databaseError('P2034');
    });
    await expect(issue()).rejects.toMatchObject(
      refusal('COLLECTIVE_INVOICE_CONCURRENT'),
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});

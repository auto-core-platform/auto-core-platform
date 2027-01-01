import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { viennaToday } from '../finance/receivables/receivables-bucket.js';
import { TransferPaymentService } from './transfer-payment.service.js';
import {
  asMember,
  inClosingUntil,
  refusedInClosing,
} from '../finance/closing-permission.spec.support.js';

function invoice(status: string, gross = '100.00', paid: string[] = []) {
  return {
    id: 'inv-1',
    status,
    date: new Date('2026-12-01'),
    date_day: new Date('2026-12-01'),
    legal_entity_id: 'le-1',
    site_id: 'site-1',
    total_gross: new Prisma.Decimal(gross),
    credit_notes: [],
    payments: paid.map((amount, index) => ({
      id: `p${index}`,
      status: 'SETTLED',
      amount: new Prisma.Decimal(amount),
    })),
  };
}

function build(role: string, found: ReturnType<typeof invoice>) {
  const tx = {
    payment: {
      create: jest.fn().mockResolvedValue({ id: 'pay-1' }),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    invoice: {
      findFirst: jest.fn().mockResolvedValue(found),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    auditLog: { create: jest.fn() },
    legalEntityFinanceSettings: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'site-1', is_active: true }]),
    $executeRaw: jest.fn(),
  };
  const prisma = {
    ...tx,
    user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1' }) },
    tenantMember: { findFirst: jest.fn().mockResolvedValue({ id: 'm1' }) },
    siteMembership: { findFirst: jest.fn().mockResolvedValue({ id: 's1' }) },
    payment: {
      ...tx.payment,
      findFirst: jest.fn().mockResolvedValue(null),
    },
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const tenantContext = {
    getTenantId: jest.fn().mockResolvedValue('t1'),
    getAuthenticatedUser: jest.fn().mockReturnValue({ role, userId: 'fb1' }),
  };
  const siteContext = { getSiteId: jest.fn().mockResolvedValue('site-1') };
  const settlement = { getSettlement: jest.fn().mockResolvedValue({}) };
  const service = new TransferPaymentService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
    settlement as never,
  );
  return { service, tx, prisma };
}

const dto = (over: Record<string, unknown> = {}) => ({
  idempotencyKey: '5b8f5a5e-6d1f-4b54-8f0b-0a8f1f1f1f1f',
  bookingDate: viennaToday(),
  amount: '60.00',
  reference: 'Ref',
  ...over,
});

describe('TransferPaymentService (AUT-2640)', () => {
  it('rejects roles without bank access before touching any data', async () => {
    const { service, prisma } = build('SALES', invoice('ISSUED'));
    await expect(service.record('inv-1', dto())).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      service.reverse('inv-1', 'p1', { reason: 'x' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects a CANCELLED invoice with INVOICE_NOT_ISSUED and writes nothing', async () => {
    const { service, tx } = build('ACCOUNTING', invoice('CANCELLED'));
    await expect(service.record('inv-1', dto())).rejects.toMatchObject({
      response: { code: 'INVOICE_NOT_ISSUED' },
    });
    expect(tx.payment.create).not.toHaveBeenCalled();
  });

  it('books a transfer of a month in closing only with the permission (AUT-4900)', async () => {
    const day = viennaToday();
    const { service, tx } = build('ACCOUNTING', invoice('ISSUED'));
    tx.legalEntityFinanceSettings.findFirst.mockResolvedValue(
      inClosingUntil(day),
    );

    await expect(
      asMember('SALES', () => service.record('inv-1', dto())),
    ).rejects.toMatchObject(refusedInClosing(day));
    expect(tx.payment.create).not.toHaveBeenCalled();

    await asMember('ACCOUNTING', () => service.record('inv-1', dto()));
    expect(tx.payment.create).toHaveBeenCalledTimes(1);
  });
});

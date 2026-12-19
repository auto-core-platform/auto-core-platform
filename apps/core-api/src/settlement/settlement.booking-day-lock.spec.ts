import { UnprocessableEntityException } from '@nestjs/common';
import { RksvMode } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { SettlementService } from './settlement.service.js';
import { SETTLEMENT_ERROR_CODES } from './settlement.constants.js';

// AUT-2907: cash payments are checked against the lock date on their own day, not the invoice date.
describe('SettlementService booking day vs lock date (AUT-2907)', () => {
  const tenantId = 'tenant-1';
  const lockDate = new Date('2026-11-30');
  // The invoice itself lies in the locked month.
  const invoice = {
    id: 'invoice-1',
    tenant_id: tenantId,
    site_id: 'site-1',
    legal_entity_id: 'le-1',
    invoice_number: 'RE-2026-0031',
    date: new Date('2026-11-30'),
    total_gross: '120.00',
    currency: 'EUR',
  };
  const register = {
    id: 'register-1',
    legal_entity_id: 'le-1',
    site_id: 'site-1',
    provider_state: 'INITIALIZED',
    provider_cash_register_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    env: 'TEST',
  };

  // An existing payment stops the flow right after the lock check, so reaching it proves the day was open.
  function build() {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      financeSettings: {
        findFirst: jest.fn().mockResolvedValue({ lock_date: lockDate }),
      },
      legalEntityFinanceSettings: {
        findFirst: jest.fn().mockResolvedValue({ lock_date: lockDate }),
      },
      payment: { findFirst: jest.fn().mockResolvedValue({ id: 'pay-1' }) },
    };
    const prisma = {
      fiscalRegister: { findFirst: jest.fn().mockResolvedValue(register) },
      $transaction: jest.fn((callback) => callback(tx)),
    } as unknown as PrismaService;
    const service = new SettlementService(
      prisma,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    Object.assign(service, { assertAcpRksvLiveAvailable: jest.fn() });
    return service as unknown as {
      recordExternalSettlement: (p: unknown) => Promise<unknown>;
      recordRksvSettlement: (p: unknown) => Promise<unknown>;
    };
  }

  function params(externalReceiptDate?: string) {
    return {
      tenantId,
      invoice,
      dto: {
        idempotencyKey: '00000000-0000-4000-8000-0000000000c2',
        method: 'CASH',
        ...(externalReceiptDate
          ? { externalReceiptNumber: 'K-1', externalReceiptDate }
          : {}),
      },
      recordedByUserId: 'user-1',
      rksvMode: externalReceiptDate
        ? RksvMode.REQUIRED_EXTERNAL_KASSE
        : RksvMode.REQUIRED_ACP_RKSV,
    };
  }

  afterEach(() => {
    jest.useRealTimers();
  });

  it('accepts an external cash receipt dated after the lock date on a locked-month invoice', async () => {
    await expect(
      build().recordExternalSettlement(params('2026-12-18')),
    ).rejects.toMatchObject({
      response: { code: SETTLEMENT_ERROR_CODES.SETTLEMENT_NOT_IN_SLICE },
    });
  });

  it('rejects an external cash receipt dated in the locked period and names the lock day', async () => {
    const attempt = build().recordExternalSettlement(params('2026-11-20'));
    await expect(attempt).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(attempt).rejects.toMatchObject({
      response: { code: 'FISCAL_PERIOD_LOCKED', lockDay: '2026-11-30' },
    });
  });

  it('accepts a cash payment signed today when today is after the lock date', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-18T10:00:00Z') });
    await expect(build().recordRksvSettlement(params())).rejects.toMatchObject({
      response: { code: SETTLEMENT_ERROR_CODES.SETTLEMENT_NOT_IN_SLICE },
    });
  });

  it('rejects a cash payment signed on a locked day', async () => {
    jest.useFakeTimers({ now: new Date('2026-11-30T10:00:00Z') });
    await expect(build().recordRksvSettlement(params())).rejects.toMatchObject({
      response: { code: 'FISCAL_PERIOD_LOCKED', lockDay: '2026-11-30' },
    });
  });
});

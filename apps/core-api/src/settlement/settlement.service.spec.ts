import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  CreditNoteStatus,
  FiscalReceiptState,
  FiscalReceiptType,
  PaymentStatus,
  Prisma,
  RksvMode,
} from '@prisma/client';
import { buildSettlementSnapshot } from './settlement.test-fixtures.js';
import { SETTLEMENT_ERROR_CODES } from './settlement.constants.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { FiskalySignAtFixtureProvider } from './fiskaly-sign-at-fixture.provider.js';
import { FiskalySignAtHttpAdapter } from './fiskaly-sign-at-http.adapter.js';
import type { FiskalySignAtProvider } from './fiskaly-sign-at.types.js';
import { SettlementService } from './settlement.service.js';
import { legacyAccessOfRole } from '../permissions/permission-resolver.js';
import { hashSettlementRecordRequest } from './settlement-request-hash.js';

describe('SettlementService', () => {
  const tenantId = 'tenant-1';
  const siteId = 'site-1';
  const invoiceId = 'invoice-1';

  /** Resolves the session role as the real resolver would, without the payment grant. */
  function permissionsFor(role: string) {
    return {
      resolveUser: jest
        .fn()
        .mockImplementation(() => Promise.resolve(legacyAccessOfRole(role))),
    };
  }

  function createService(
    prisma: PrismaService,
    options?: { role?: string; provider?: FiskalySignAtProvider },
  ) {
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(tenantId),
      getAuthenticatedUser: jest.fn().mockReturnValue({
        userId: 'fb-1',
        role: options?.role ?? 'OWNER',
      }),
    } as unknown as TenantContextService;
    const siteContext = {
      getSiteId: jest.fn().mockResolvedValue(siteId),
    } as unknown as SiteContextService;
    const provider = options?.provider ?? new FiskalySignAtFixtureProvider();
    const dashboardRealtime = {
      emitEntityUpdated: jest.fn(),
    };
    return {
      service: new SettlementService(
        prisma,
        tenantContext,
        siteContext,
        dashboardRealtime as never,
        provider,
        permissionsFor(options?.role ?? 'OWNER') as never,
      ),
      provider,
      dashboardRealtime,
    };
  }

  function issuedWorkshopInvoice() {
    return {
      id: invoiceId,
      tenant_id: tenantId,
      site_id: siteId,
      legal_entity_id: 'le-1',
      invoice_number: 'RE-2026-0001',
      date: new Date('2026-10-15T10:00:00Z'),
      total_gross: '120.00',
      currency: 'EUR',
    };
  }

  describe('getSettlement main payment (AUT-2542)', () => {
    const row = (
      id: string,
      status: PaymentStatus,
      amount: string,
      at: string,
    ) => ({
      id,
      status,
      method: 'CASH',
      amount: { toFixed: () => amount },
      currency: 'EUR',
      idempotency_key: id,
      external_receipt_number: null,
      external_receipt_date: null,
      createdAt: new Date(at),
      fiscal_receipts: [],
    });

    function settlementWith(
      payments: ReturnType<typeof row>[],
      downPayment: { id: string } | null = null,
    ) {
      const prisma = {
        payment: {
          findFirst: jest.fn(
            ({ where }: { where: { status?: { not: PaymentStatus } } }) =>
              Promise.resolve(
                payments
                  .filter((p) => p.status !== where.status?.not)
                  .sort(
                    (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
                  )[0] ?? null,
              ),
          ),
          findMany: jest.fn().mockResolvedValue([]),
        },
        cashRegister: { findMany: jest.fn().mockResolvedValue([]) },
        legalEntity: {
          findFirst: jest.fn().mockResolvedValue({
            country_iso: 'AT',
            rksv_mode: RksvMode.REQUIRED_ACP_RKSV,
          }),
        },
        site: {
          findFirst: jest.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
        },
        invoiceWriteOff: { findMany: jest.fn().mockResolvedValue([]) },
      } as unknown as PrismaService;
      const { service } = createService(prisma);
      Object.assign(service, {
        assertSettlementAccess: jest.fn().mockResolvedValue(undefined),
        loadInvoiceForSite: jest.fn().mockResolvedValue({
          ...issuedWorkshopInvoice(),
          status: 'ISSUED',
          total_gross: '372.18',
          payments: payments.map(({ id, status, amount }) => ({
            id,
            status,
            amount,
          })),
          credit_notes: [],
          down_payment: downPayment,
        }),
      });
      return service.getSettlement(invoiceId);
    }

    it('shows the valid 60.00 payment, not the newer reversed 312.18, and 312.18 open', async () => {
      const result = await settlementWith([
        row('valid', PaymentStatus.SETTLED, '60.00', '2026-12-14T10:00:00Z'),
        row('undone', PaymentStatus.REVERSED, '312.18', '2026-12-14T11:00:00Z'),
      ]);
      expect(result.payment?.id).toBe('valid');
      expect(result.payment?.amount).toBe('60.00');
      expect(result.outstanding).toBe('312.18');
    });

    it('AUT-4237: offers a bad-debt write-off except on a down payment invoice', async () => {
      await expect(settlementWith([])).resolves.toMatchObject({
        badDebtPossible: true,
      });
      await expect(settlementWith([], { id: 'dp' })).resolves.toMatchObject({
        badDebtPossible: false,
      });
    });

    it('has no main payment and the full amount open when all payments are reversed', async () => {
      const result = await settlementWith([
        row('undone', PaymentStatus.REVERSED, '312.18', '2026-12-14T11:00:00Z'),
      ]);
      expect(result.payment).toBeNull();
      expect(result.outstanding).toBe('372.18');
    });
  });

  it('loads the invoice before reconcile touches the provider', async () => {
    const openReceipt = {
      id: 'receipt-1',
      provider_receipt_id: '11111111-2222-4333-8444-555555555555',
      request_body: { receipt_type: 'NORMAL' },
      fiscal_register_id: 'register-1',
      receipt_type: FiscalReceiptType.NORMAL,
      state: FiscalReceiptState.PENDING,
    };
    const payment = {
      id: 'payment-1',
      status: PaymentStatus.PENDING,
      method: 'CASH',
      amount: { toFixed: () => '120.00' },
      currency: 'EUR',
      idempotency_key: 'key-1',
      external_receipt_number: null,
      external_receipt_date: null,
      fiscal_receipts: [openReceipt],
    };
    const invoice = {
      id: invoiceId,
      tenant_id: tenantId,
      site_id: siteId,
      legal_entity_id: 'le-1',
    };
    const prisma = {
      payment: {
        findFirst: jest.fn().mockResolvedValue(payment),
        findFirstOrThrow: jest.fn().mockResolvedValue(payment),
      },
      cashRegister: { findMany: jest.fn().mockResolvedValue([]) },
      legalEntity: {
        findFirst: jest.fn().mockResolvedValue({
          country_iso: 'AT',
          rksv_mode: RksvMode.REQUIRED_ACP_RKSV,
        }),
      },
      fiscalRegister: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'register-1',
          tenant_id: tenantId,
          legal_entity_id: 'le-1',
          provider_cash_register_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
          env: 'TEST',
        }),
      },
    } as unknown as PrismaService;
    const { service } = createService(prisma);
    const loadInvoice = jest
      .fn<Promise<unknown>, [string, string, string]>()
      .mockResolvedValue(invoice);
    const sync = jest
      .fn<Promise<void>, unknown[]>()
      .mockResolvedValue(undefined);
    Object.assign(service, {
      assertSettlementAccess: jest
        .fn<Promise<void>, [string, string]>()
        .mockResolvedValue(undefined),
      loadInvoiceForSite: loadInvoice,
      syncOpenFiscalReceipt: sync,
    });

    await service.reconcileSettlement(invoiceId, {
      idempotencyKey: 'key-1',
    });

    expect(sync).toHaveBeenCalledWith(
      tenantId,
      siteId,
      invoice,
      payment,
      openReceipt,
    );
    expect(loadInvoice.mock.invocationCallOrder[0]).toBeLessThan(
      sync.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
    );
  });

  it('returns 404 for reconcile when the invoice is not on the active site', async () => {
    const prisma = {
      payment: { findFirst: jest.fn() },
      cashRegister: { findMany: jest.fn().mockResolvedValue([]) },
      legalEntity: { findFirst: jest.fn() },
    } as unknown as PrismaService;
    const { service } = createService(prisma);
    // jest.spyOn cannot target private methods; typed fakes are set on the instance.
    Object.assign(service, {
      assertSettlementAccess: jest
        .fn<Promise<void>, [string, string]>()
        .mockResolvedValue(undefined),
      loadInvoiceForSite: jest
        .fn<Promise<unknown>, [string, string, string]>()
        .mockRejectedValue(new NotFoundException('Invoice not found')),
    });

    await expect(
      service.reconcileSettlement(invoiceId, { idempotencyKey: 'key-1' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('loads the invoice before provider sync on idempotent record replay', async () => {
    const requestHash = hashSettlementRecordRequest({
      invoiceId,
      method: 'CASH',
      amount: '120.00',
      currency: 'EUR',
      mode: RksvMode.REQUIRED_ACP_RKSV,
    });
    const prisma = {
      creditNote: {
        count: jest.fn().mockResolvedValue(0),
      },
      payment: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'payment-1',
          invoice_id: invoiceId,
          status: PaymentStatus.PENDING,
          request_hash: requestHash,
          method: 'CASH',
          amount: { toFixed: () => '120.00' },
          currency: 'EUR',
          idempotency_key: 'key-1',
          external_receipt_number: null,
          external_receipt_date: null,
          fiscal_receipts: [
            {
              id: 'receipt-1',
              state: FiscalReceiptState.PENDING,
              provider_receipt_id: '11111111-2222-4333-8444-555555555555',
              request_body: {},
              fiscal_register_id: 'register-1',
              receipt_type: FiscalReceiptType.NORMAL,
            },
          ],
        }),
        findFirstOrThrow: jest.fn().mockResolvedValue({
          id: 'payment-1',
          status: PaymentStatus.PENDING,
          method: 'CASH',
          amount: { toFixed: () => '120.00' },
          currency: 'EUR',
          idempotency_key: 'key-1',
          external_receipt_number: null,
          external_receipt_date: null,
          fiscal_receipts: [],
        }),
      },
      cashRegister: { findMany: jest.fn().mockResolvedValue([]) },
      legalEntity: {
        findFirstOrThrow: jest.fn().mockResolvedValue({
          country_iso: 'AT',
          rksv_mode: RksvMode.REQUIRED_ACP_RKSV,
        }),
      },
    } as unknown as PrismaService;
    const { service } = createService(prisma);
    const invoice = {
      id: invoiceId,
      tenant_id: tenantId,
      site_id: siteId,
      legal_entity_id: 'le-1',
      total_gross: { toFixed: () => '120.00' },
      currency: 'EUR',
    };
    const loadInvoice = jest
      .fn<Promise<unknown>, [string, string, string]>()
      .mockResolvedValue(invoice);
    const sync = jest
      .fn<Promise<void>, unknown[]>()
      .mockResolvedValue(undefined);
    Object.assign(service, {
      assertSettlementAccess: jest
        .fn<Promise<void>, [string, string]>()
        .mockResolvedValue(undefined),
      loadInvoiceForSite: loadInvoice,
      syncOpenFiscalReceipt: sync,
    });

    await service.recordSettlement(invoiceId, {
      idempotencyKey: 'key-1',
      method: 'CASH',
    });

    expect(loadInvoice.mock.invocationCallOrder[0]).toBeLessThan(
      sync.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
    );
  });

  it('refuses RKSV settlement when the register legal entity mismatches the invoice', async () => {
    const invoice = {
      id: invoiceId,
      tenant_id: tenantId,
      site_id: siteId,
      legal_entity_id: 'le-invoice',
      total_gross: { toFixed: () => '120.00' },
      currency: 'EUR',
      date: new Date(),
    };
    const prisma = {
      payment: { findFirst: jest.fn().mockResolvedValue(null) },
      cashRegister: { findMany: jest.fn().mockResolvedValue([]) },
      legalEntity: {
        findFirstOrThrow: jest.fn().mockResolvedValue({
          country_iso: 'AT',
          rksv_mode: RksvMode.REQUIRED_ACP_RKSV,
        }),
      },
      fiscalRegister: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'register-1',
          tenant_id: tenantId,
          site_id: siteId,
          legal_entity_id: 'le-other',
          provider_state: 'INITIALIZED',
          provider_cash_register_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
          env: 'TEST',
        }),
      },
    } as unknown as PrismaService;
    const { service } = createService(prisma);

    await expect(
      (
        service as unknown as {
          recordRksvSettlement: (params: unknown) => Promise<unknown>;
        }
      ).recordRksvSettlement({
        tenantId,
        invoice,
        dto: {
          idempotencyKey: '00000000-0000-4000-8000-0000000000c2',
          method: 'CASH',
        },
        requestHash: 'hash',
        recordedByUserId: 'user-1',
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it.each(['SALES', 'TECH'] as const)(
    'denies %s before any provider call on recordSettlement',
    async (role) => {
      const prisma = {} as unknown as PrismaService;
      const { service, provider } = createService(prisma, { role });
      const signSpy = jest.spyOn(provider, 'signReceipt');

      await expect(
        service.recordSettlement(invoiceId, {
          idempotencyKey: 'key-1',
          method: 'CASH',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(signSpy).not.toHaveBeenCalled();
    },
  );

  it('recordSettlement idempotent replay does not allocate a second payment', async () => {
    const requestHash = hashSettlementRecordRequest({
      invoiceId,
      method: 'CASH',
      amount: '120.00',
      currency: 'EUR',
      mode: RksvMode.REQUIRED_ACP_RKSV,
    });
    const existingPayment = {
      id: 'payment-1',
      invoice_id: invoiceId,
      request_hash: requestHash,
      status: PaymentStatus.PENDING,
      method: 'CASH',
      amount: { toFixed: () => '120.00' },
      currency: 'EUR',
      idempotency_key: 'key-1',
      external_receipt_number: null,
      external_receipt_date: null,
      fiscal_receipts: [],
    };
    const prisma = {
      creditNote: {
        count: jest.fn().mockResolvedValue(0),
      },
      payment: {
        findFirst: jest.fn().mockResolvedValue(existingPayment),
        findFirstOrThrow: jest.fn().mockResolvedValue(existingPayment),
      },
      cashRegister: { findMany: jest.fn().mockResolvedValue([]) },
      legalEntity: {
        findFirstOrThrow: jest.fn().mockResolvedValue({
          country_iso: 'AT',
          rksv_mode: RksvMode.REQUIRED_ACP_RKSV,
        }),
      },
    } as unknown as PrismaService;
    const { service } = createService(prisma);
    Object.assign(service, {
      assertSettlementAccess: jest
        .fn<Promise<void>, [string, string]>()
        .mockResolvedValue(undefined),
      loadInvoiceForSite: jest
        .fn<Promise<unknown>, [string, string, string]>()
        .mockResolvedValue({
          id: invoiceId,
          tenant_id: tenantId,
          site_id: siteId,
          legal_entity_id: 'le-1',
          total_gross: { toFixed: () => '120.00' },
          currency: 'EUR',
        }),
    });
    const recordRksvSpy = jest
      .fn<Promise<unknown>, [unknown]>()
      .mockResolvedValue({});
    Object.assign(service, { recordRksvSettlement: recordRksvSpy });

    await service.recordSettlement(invoiceId, {
      idempotencyKey: 'key-1',
      method: 'CASH',
    });

    expect(recordRksvSpy).not.toHaveBeenCalled();
  });

  it('recordRksvSettlement leaves one payment when allocation runs twice under register lock', async () => {
    const invoice = {
      id: invoiceId,
      status: 'FINALIZED',
      tenant_id: tenantId,
      site_id: siteId,
      legal_entity_id: 'le-1',
      invoice_number: 'RE-1',
      total_gross: { toFixed: () => '120.00' },
      currency: 'EUR',
      date: new Date('2026-01-15'),
    };
    const register = {
      id: 'register-1',
      tenant_id: tenantId,
      site_id: siteId,
      legal_entity_id: 'le-1',
      provider_state: 'INITIALIZED',
      provider_cash_register_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      env: 'TEST',
    };
    const allocatedPayments: string[] = [];
    const reopenStatuses: unknown[] = [];
    const storedPayment = { id: 'pay-1' };
    const prisma = {
      cashRegister: { findMany: jest.fn().mockResolvedValue([]) },
      fiscalRegister: {
        findFirst: jest.fn().mockResolvedValue(register),
      },
      $transaction: jest.fn().mockImplementation(async (callback) => {
        const tx = {
          $queryRaw: jest
            .fn()
            .mockResolvedValue([{ id: siteId, is_active: true }]),
          financeSettings: {
            findFirst: jest.fn().mockResolvedValue({ lock_date: null }),
          },
          legalEntityFinanceSettings: {
            findFirst: jest.fn().mockResolvedValue({ lock_date: null }),
          },
          invoice: {
            findFirstOrThrow: jest.fn().mockResolvedValue({
              total_gross: '120.00',
              credit_notes: [],
              payments: [],
            }),
          },
          payment: {
            findFirst: jest
              .fn()
              .mockImplementation(() =>
                allocatedPayments.length > 0 ? storedPayment : null,
              ),
            create: jest.fn().mockImplementation(({ data }) => {
              reopenStatuses.push(data.bank_reopen_status);
              allocatedPayments.push('pay-1');
              return storedPayment;
            }),
          },
          fiscalReceipt: {
            create: jest.fn().mockResolvedValue({ id: 'fr-1' }),
          },
        };
        return callback(tx);
      }),
      invoice: {
        findFirstOrThrow: jest.fn().mockResolvedValue(invoice),
      },
      payment: {
        findFirstOrThrow: jest.fn().mockResolvedValue({
          id: 'pay-1',
          status: PaymentStatus.PENDING,
          method: 'CASH',
          amount: { toFixed: () => '120.00' },
          currency: 'EUR',
          idempotency_key: '00000000-0000-4000-8000-0000000000c2',
          external_receipt_number: null,
          external_receipt_date: null,
          fiscal_receipts: [],
        }),
      },
    } as unknown as PrismaService;
    const { service } = createService(prisma);
    Object.assign(service, {
      invokeProviderSign: jest
        .fn<Promise<void>, [unknown]>()
        .mockResolvedValue(undefined),
    });

    const params = {
      tenantId,
      invoice,
      dto: {
        idempotencyKey: '00000000-0000-4000-8000-0000000000c2',
        method: 'CASH' as const,
      },
      requestHash: 'hash',
      recordedByUserId: 'user-1',
      rksvMode: RksvMode.REQUIRED_ACP_RKSV,
    };

    await (
      service as unknown as {
        recordRksvSettlement: (p: typeof params) => Promise<unknown>;
      }
    ).recordRksvSettlement(params);

    await expect(
      (
        service as unknown as {
          recordRksvSettlement: (p: typeof params) => Promise<unknown>;
        }
      ).recordRksvSettlement({
        ...params,
        dto: {
          ...params.dto,
          idempotencyKey: '00000000-0000-4000-8000-0000000000c3',
        },
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    expect(allocatedPayments).toHaveLength(1);
    // AUT-4237: the status to go back to when the invoice is open again.
    expect(reopenStatuses).toEqual(['FINALIZED']);
  });

  it('persists signed:false from the provider once via invokeProviderSign', async () => {
    const provider = new FiskalySignAtFixtureProvider();
    provider.contractServer.configure({
      successBodyTemplate: {
        signed: false,
        hints: ['Sicherheitseinrichtung ausgefallen'],
        _env: 'TEST',
        receipt_number: '99',
      },
    });
    const prisma = { $transaction: jest.fn() } as unknown as PrismaService;
    const { service } = createService(prisma, { provider });
    const fiscalUpdate = jest.fn().mockResolvedValue({
      id: 'receipt-1',
      state: FiscalReceiptState.SIGNED,
      payment: { site_id: siteId },
    });
    (service as unknown as { prisma: PrismaService }).prisma.$transaction = jest
      .fn()
      .mockImplementation(async (callback: (tx: unknown) => Promise<void>) => {
        await callback({
          fiscalReceipt: { update: fiscalUpdate },
          payment: { update: jest.fn() },
          invoice: {
            findFirstOrThrow: jest.fn().mockResolvedValue({
              total_gross: '120.00',
              credit_notes: [],
              payments: [{ status: PaymentStatus.SETTLED, amount: '120.00' }],
            }),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          },
        });
      });

    await (
      service as unknown as {
        invokeProviderSign: (params: unknown) => Promise<void>;
      }
    ).invokeProviderSign({
      tenantId,
      siteId,
      invoiceId,
      paymentId: 'payment-1',
      fiscalReceiptId: 'receipt-1',
      cashRegisterId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      providerReceiptId: '11111111-2222-4333-8444-555555555555',
      requestBody: { receipt_type: 'NORMAL' },
      isCancellation: false,
      registerEnv: 'TEST',
    });

    await (
      service as unknown as {
        invokeProviderSign: (params: unknown) => Promise<void>;
      }
    ).invokeProviderSign({
      tenantId,
      siteId,
      invoiceId,
      paymentId: 'payment-1',
      fiscalReceiptId: 'receipt-1',
      cashRegisterId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      providerReceiptId: '11111111-2222-4333-8444-555555555555',
      requestBody: { receipt_type: 'NORMAL' },
      isCancellation: false,
      registerEnv: 'TEST',
    });

    expect(
      provider.contractServer.calls.filter((call) => call.method === 'PUT'),
    ).toHaveLength(1);
    expect(fiscalUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          response_body: expect.objectContaining({ signed: false }),
        }),
      }),
    );
  });

  it('replays an idempotent request with the original payment even when the outstanding amount is now 0 (hash uses the stored collected amount)', async () => {
    const stored = {
      id: 'payment-1',
      invoice_id: invoiceId,
      status: PaymentStatus.SETTLED_EXTERNAL,
      request_hash: hashSettlementRecordRequest({
        invoiceId,
        method: 'CASH',
        amount: '100.00',
        currency: 'EUR',
        mode: RksvMode.REQUIRED_EXTERNAL_KASSE,
      }),
      method: 'CASH',
      amount: new Prisma.Decimal('100.00'),
      currency: 'EUR',
      idempotency_key: 'key-1',
      external_receipt_number: null,
      external_receipt_date: null,
      fiscal_receipts: [],
    };
    const prisma = {
      payment: {
        findFirst: jest.fn().mockResolvedValue(stored),
        findFirstOrThrow: jest.fn().mockResolvedValue(stored),
      },
      cashRegister: { findMany: jest.fn().mockResolvedValue([]) },
      legalEntity: {
        findFirstOrThrow: jest
          .fn()
          .mockResolvedValue({ rksv_mode: RksvMode.REQUIRED_EXTERNAL_KASSE }),
      },
    } as unknown as PrismaService;
    const { service } = createService(prisma);
    Object.assign(service, {
      assertSettlementAccess: jest
        .fn<Promise<void>, [string, string]>()
        .mockResolvedValue(undefined),
      loadInvoiceForSite: jest.fn().mockResolvedValue({
        ...issuedWorkshopInvoice(),
        credit_notes: [
          { status: CreditNoteStatus.FINALIZED, total_gross: '20.00' },
        ],
        payments: [
          { status: PaymentStatus.SETTLED_EXTERNAL, amount: '100.00' },
        ],
      }),
    });

    const replay = await service.recordSettlement(invoiceId, {
      idempotencyKey: 'key-1',
      method: 'CASH',
    });

    expect(replay.payment?.id).toBe('payment-1');
    expect(replay.payment?.amount).toBe('100.00');
  });

  function rksvTxHarness(txInvoice: unknown) {
    const paymentCreate = jest
      .fn()
      .mockRejectedValue(new Error('stop-after-create'));
    const prisma = {
      cashRegister: { findMany: jest.fn().mockResolvedValue([]) },
      fiscalRegister: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'reg-1',
          tenant_id: tenantId,
          site_id: siteId,
          legal_entity_id: 'le-1',
          provider_state: 'INITIALIZED',
          provider_cash_register_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
          env: 'TEST',
        }),
      },
      $transaction: jest.fn().mockImplementation(async (callback) =>
        callback({
          $queryRaw: jest
            .fn()
            .mockResolvedValue([{ id: siteId, is_active: true }]),
          financeSettings: {
            findFirst: jest.fn().mockResolvedValue({ lock_date: null }),
          },
          legalEntityFinanceSettings: {
            findFirst: jest.fn().mockResolvedValue({ lock_date: null }),
          },
          invoice: { findFirstOrThrow: jest.fn().mockResolvedValue(txInvoice) },
          payment: {
            findFirst: jest.fn().mockResolvedValue(null),
            create: paymentCreate,
          },
          fiscalReceipt: { create: jest.fn() },
        }),
      ),
    } as unknown as PrismaService;
    const { service, provider } = createService(prisma);
    const run = () =>
      (
        service as unknown as {
          recordRksvSettlement: (p: unknown) => Promise<unknown>;
        }
      ).recordRksvSettlement({
        tenantId,
        invoice: { ...issuedWorkshopInvoice(), credit_notes: [], payments: [] },
        dto: {
          idempotencyKey: '00000000-0000-4000-8000-0000000000c4',
          method: 'CASH' as const,
        },
        recordedByUserId: 'user-1',
        rksvMode: RksvMode.REQUIRED_ACP_RKSV,
      });
    return { run, paymentCreate, signSpy: jest.spyOn(provider, 'signReceipt') };
  }

  it('refuses inside the write transaction when a full credit note finalizes after the outer read', async () => {
    const { run, paymentCreate, signSpy } = rksvTxHarness({
      total_gross: '120.00',
      credit_notes: [
        { status: CreditNoteStatus.FINALIZED, total_gross: '120.00' },
      ],
      payments: [],
    });

    let caught: unknown;
    try {
      await run();
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(UnprocessableEntityException);
    expect(
      (caught as UnprocessableEntityException).getResponse(),
    ).toMatchObject({
      code: SETTLEMENT_ERROR_CODES.SETTLEMENT_NOTHING_OUTSTANDING,
    });
    expect(paymentCreate).not.toHaveBeenCalled();
    expect(signSpy).not.toHaveBeenCalled();
  });

  it('collects the in-transaction outstanding amount (not the stale outer read) when a partial credit note finalizes after the outer read', async () => {
    const { run, paymentCreate } = rksvTxHarness({
      total_gross: '120.00',
      credit_notes: [
        { status: CreditNoteStatus.FINALIZED, total_gross: '20.00' },
      ],
      payments: [],
    });

    await expect(run()).rejects.toThrow('stop-after-create');

    const created = paymentCreate.mock.calls[0][0].data
      .amount as Prisma.Decimal;
    expect(created.toFixed(2)).toBe('100.00');
  });

  // AUT-2907: the lock date applies to the day of the payment, not to the invoice date (30.11., locked).
  describe('booking day vs lock date (AUT-2907)', () => {
    const lockDate = new Date('2026-11-30');
    const txFor = (create: jest.Mock) => ({
      $queryRaw: jest.fn().mockResolvedValue([{ id: siteId, is_active: true }]),
      financeSettings: {
        findFirst: jest.fn().mockResolvedValue({ lock_date: lockDate }),
      },
      legalEntityFinanceSettings: {
        findFirst: jest.fn().mockResolvedValue({ lock_date: lockDate }),
      },
      invoice: {
        findFirstOrThrow: jest.fn().mockResolvedValue({
          total_gross: '120.00',
          credit_notes: [],
          payments: [],
        }),
      },
      payment: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        create,
      },
      fiscalReceipt: { findFirst: jest.fn().mockResolvedValue(null), create },
    });
    const invoiceRow = (status: string) => ({
      id: invoiceId,
      tenant_id: tenantId,
      site_id: siteId,
      legal_entity_id: 'le-1',
      workshop_order_id: 'wo-1',
      sales_order_id: null,
      is_credit_note: false,
      tax_mode: 'STANDARD',
      status,
      total_gross: new Prisma.Decimal('120.00'),
      currency: 'EUR',
      date: new Date('2026-11-30T10:00:00.000Z'),
      date_day: new Date('2026-11-30'),
      snapshot: buildSettlementSnapshot(invoiceId),
      credit_notes: [],
      payments: [],
    });
    const baseRows = (mode: RksvMode, create: jest.Mock) => ({
      tenantMember: {
        findFirst: jest.fn().mockResolvedValue({ id: 'tm-1', role: 'OWNER' }),
      },
      siteMembership: {
        findFirst: jest.fn().mockResolvedValue({ id: 'sm-1' }),
      },
      site: { findFirst: jest.fn().mockResolvedValue({ id: siteId }) },
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'user-1' }) },
      creditNote: { count: jest.fn().mockResolvedValue(0) },
      cashRegister: { findMany: jest.fn().mockResolvedValue([]) },
      legalEntity: {
        findFirstOrThrow: jest.fn().mockResolvedValue({
          id: 'le-1',
          country_iso: 'AT',
          rksv_mode: mode,
        }),
        findFirst: jest.fn().mockResolvedValue({
          id: 'le-1',
          country_iso: 'AT',
          rksv_mode: mode,
        }),
      },
      fiscalRegister: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'reg-1',
          tenant_id: tenantId,
          site_id: siteId,
          legal_entity_id: 'le-1',
          provider_state: 'INITIALIZED',
          provider_cash_register_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
          env: 'TEST',
        }),
      },
      $transaction: jest
        .fn()
        .mockImplementation((callback) => callback(txFor(create))),
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('recordSettlement takes no payment while ACP with TSE cannot sign (AUT-4488)', async () => {
      const create = jest.fn();
      const prisma = {
        ...baseRows(RksvMode.REQUIRED_ACP_TSE, create),
        invoice: {
          findFirst: jest.fn().mockResolvedValue(invoiceRow('ISSUED')),
        },
        payment: { findFirst: jest.fn().mockResolvedValue(null) },
      } as unknown as PrismaService;
      const { service, provider } = createService(prisma);
      const signSpy = jest.spyOn(provider, 'signReceipt');

      await expect(
        service.recordSettlement(invoiceId, {
          idempotencyKey: '00000000-0000-4000-8000-0000000000d2',
          method: 'CASH',
        }),
      ).rejects.toMatchObject({ response: { code: 'FISCAL_PATH_DISABLED' } });
      expect(create).not.toHaveBeenCalled();
      expect(signSpy).not.toHaveBeenCalled();
    });

    it.each([
      [
        'external receipt day after the lock date',
        RksvMode.REQUIRED_EXTERNAL_KASSE,
        '2026-12-18',
        true,
      ],
      [
        'external receipt day on the lock date',
        RksvMode.REQUIRED_EXTERNAL_KASSE,
        '2026-11-30',
        false,
      ],
      [
        'cash signed after the lock date',
        RksvMode.REQUIRED_ACP_RKSV,
        '2026-12-18',
        true,
      ],
      [
        'cash signed on the lock date',
        RksvMode.REQUIRED_ACP_RKSV,
        '2026-11-30',
        false,
      ],
    ])('recordSettlement: %s', async (_name, mode, day, open) => {
      jest.useFakeTimers({ now: new Date(`${day}T10:00:00Z`) });
      const create = jest
        .fn()
        .mockRejectedValue(new Error('stop-after-create'));
      const prisma = {
        ...baseRows(mode, create),
        invoice: {
          findFirst: jest.fn().mockResolvedValue(invoiceRow('ISSUED')),
        },
        payment: { findFirst: jest.fn().mockResolvedValue(null) },
      } as unknown as PrismaService;
      const { service } = createService(prisma);
      const attempt = service.recordSettlement(invoiceId, {
        idempotencyKey: '00000000-0000-4000-8000-0000000000d1',
        method: 'CASH',
        ...(mode === RksvMode.REQUIRED_EXTERNAL_KASSE
          ? { externalReceiptNumber: 'K-1', externalReceiptDate: day }
          : {}),
      });

      if (open) {
        // The payment is written: the lock check let the day through.
        await expect(attempt).rejects.toThrow('stop-after-create');
        expect(create).toHaveBeenCalledTimes(1);
      } else {
        await expect(attempt).rejects.toMatchObject({
          response: { code: 'FISCAL_PERIOD_LOCKED', lockDay: '2026-11-30' },
        });
        expect(create).not.toHaveBeenCalled();
      }
    });

    it.each([
      ['signed after the lock date', '2026-12-10T09:00:00.000Z', true],
      ['signed on the lock date', '2026-11-30T09:00:00.000Z', false],
    ])(
      'cancelFiscalReceipt: original payment %s',
      async (_name, signedAt, open) => {
        const create = jest
          .fn()
          .mockRejectedValue(new Error('stop-after-create'));
        const original = {
          id: 'fr-1',
          tenant_id: tenantId,
          payment_id: 'pay-1',
          fiscal_register_id: 'reg-1',
          provider_receipt_id: 'prov-fr-1',
          receipt_type: FiscalReceiptType.NORMAL,
          state: FiscalReceiptState.SIGNED,
          createdAt: new Date(signedAt),
          payment: {
            id: 'pay-1',
            invoice_id: invoiceId,
            amount: new Prisma.Decimal('120.00'),
            method: 'CASH',
            invoice: invoiceRow('PAID'),
            fiscal_receipts: [],
          },
          fiscal_register: {
            id: 'reg-1',
            tenant_id: tenantId,
            site_id: siteId,
            legal_entity_id: 'le-1',
            provider_state: 'INITIALIZED',
            provider_cash_register_id: 'cash-reg-1',
            env: 'TEST',
          },
        };
        const prisma = {
          ...baseRows(RksvMode.REQUIRED_ACP_RKSV, create),
          fiscalReceipt: {
            findFirst: jest
              .fn()
              .mockResolvedValueOnce(original)
              .mockResolvedValueOnce(null),
          },
          invoice: {
            findFirst: jest.fn().mockResolvedValue(invoiceRow('PAID')),
          },
        } as unknown as PrismaService;
        const { service } = createService(prisma);
        const attempt = service.cancelFiscalReceipt('fr-1', {
          idempotencyKey: '00000000-0000-4000-8000-0000000000d2',
        });

        if (open) {
          await expect(attempt).rejects.toThrow('stop-after-create');
          expect(create).toHaveBeenCalledTimes(1);
        } else {
          await expect(attempt).rejects.toMatchObject({
            response: { code: 'FISCAL_PERIOD_LOCKED', lockDay: '2026-11-30' },
          });
          expect(create).not.toHaveBeenCalled();
        }
      },
    );
  });

  it('rejects settlement with ACP_RKSV_UNAVAILABLE and writes no Payment or FiscalReceipt when live signing is off', async () => {
    const snapshot = buildSettlementSnapshot(invoiceId);
    const transactionMock = jest.fn();
    const prisma = {
      tenantMember: {
        findFirst: jest.fn().mockResolvedValue({ id: 'tm-1', role: 'OWNER' }),
      },
      siteMembership: {
        findFirst: jest.fn().mockResolvedValue({ id: 'sm-1' }),
      },
      site: {
        findFirst: jest.fn().mockResolvedValue({ id: siteId }),
      },
      invoice: {
        findFirst: jest.fn().mockResolvedValue({
          id: invoiceId,
          tenant_id: tenantId,
          site_id: siteId,
          legal_entity_id: 'le-1',
          workshop_order_id: 'wo-1',
          sales_order_id: null,
          is_credit_note: false,
          tax_mode: 'STANDARD',
          status: 'ISSUED',
          total_gross: new Prisma.Decimal('120.00'),
          currency: 'EUR',
          date: new Date('2026-09-01T10:00:00.000Z'),
          snapshot,
        }),
      },
      cashRegister: { findMany: jest.fn().mockResolvedValue([]) },
      legalEntity: {
        findFirstOrThrow: jest.fn().mockResolvedValue({
          id: 'le-1',
          country_iso: 'AT',
          rksv_mode: RksvMode.REQUIRED_ACP_RKSV,
        }),
      },
      payment: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      creditNote: {
        count: jest.fn().mockResolvedValue(0),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 'user-1' }),
      },
      $transaction: transactionMock,
    } as unknown as PrismaService;
    const { service } = createService(prisma, {
      provider: new FiskalySignAtHttpAdapter(null),
    });

    await expect(
      service.recordSettlement(invoiceId, {
        idempotencyKey: '00000000-0000-4000-8000-0000000000c5',
        method: 'CASH',
      }),
    ).rejects.toMatchObject({
      status: 422,
      response: expect.objectContaining({
        code: SETTLEMENT_ERROR_CODES.ACP_RKSV_UNAVAILABLE,
      }),
    });
    expect(transactionMock).not.toHaveBeenCalled();
  });

  it('rejects cancelFiscalReceipt with ACP_RKSV_UNAVAILABLE, writes no receipt, and does not call provider when live signing is off', async () => {
    const transactionMock = jest.fn();
    const prisma = {
      tenantMember: {
        findFirst: jest.fn().mockResolvedValue({ id: 'tm-1', role: 'OWNER' }),
      },
      siteMembership: {
        findFirst: jest.fn().mockResolvedValue({ id: 'sm-1' }),
      },
      site: {
        findFirst: jest.fn().mockResolvedValue({ id: siteId }),
      },
      fiscalReceipt: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce({
            id: 'fr-1',
            tenant_id: tenantId,
            payment_id: 'pay-1',
            fiscal_register_id: 'reg-1',
            provider_receipt_id: 'prov-fr-1',
            receipt_type: FiscalReceiptType.NORMAL,
            state: FiscalReceiptState.SIGNED,
            payment: {
              id: 'pay-1',
              invoice_id: invoiceId,
              amount: new Prisma.Decimal('120.00'),
              method: 'CASH',
              invoice: {
                id: invoiceId,
                site_id: siteId,
                legal_entity_id: 'le-1',
                invoice_number: 'RE-2026-0001',
                date: new Date('2026-09-01T10:00:00.000Z'),
              },
              fiscal_receipts: [],
            },
            fiscal_register: {
              id: 'reg-1',
              tenant_id: tenantId,
              site_id: siteId,
              legal_entity_id: 'le-1',
              provider_state: 'INITIALIZED',
              provider_cash_register_id: 'cash-reg-1',
              env: 'TEST',
            },
          })
          .mockResolvedValueOnce(null),
      },
      invoice: {
        findFirst: jest.fn().mockResolvedValue({
          id: invoiceId,
          tenant_id: tenantId,
          site_id: siteId,
          legal_entity_id: 'le-1',
          workshop_order_id: 'wo-1',
          sales_order_id: null,
          is_credit_note: false,
          tax_mode: 'STANDARD',
          status: 'PAID',
          total_gross: new Prisma.Decimal('120.00'),
          currency: 'EUR',
          date: new Date('2026-09-01T10:00:00.000Z'),
        }),
      },
      cashRegister: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'u-1' }) },
      legalEntity: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'le-1',
          country_iso: 'AT',
          rksv_mode: RksvMode.REQUIRED_ACP_RKSV,
        }),
      },
      $transaction: transactionMock,
    } as unknown as PrismaService;
    const provider = new FiskalySignAtHttpAdapter(null);
    const signSpy = jest.spyOn(provider, 'signReceipt');
    const retrieveSpy = jest.spyOn(provider, 'retrieveReceipt');
    const { service } = createService(prisma, { provider });

    await expect(
      service.cancelFiscalReceipt('fr-1', {
        idempotencyKey: '00000000-0000-4000-8000-0000000000c6',
      }),
    ).rejects.toMatchObject({
      status: 422,
      response: expect.objectContaining({
        code: SETTLEMENT_ERROR_CODES.ACP_RKSV_UNAVAILABLE,
      }),
    });
    expect(transactionMock).not.toHaveBeenCalled();
    expect(signSpy).not.toHaveBeenCalled();
    expect(retrieveSpy).not.toHaveBeenCalled();
  });

  it('rejects reconcileSettlement with ACP_RKSV_UNAVAILABLE and does not call provider when live signing is off', async () => {
    const transactionMock = jest.fn();
    const prisma = {
      tenantMember: {
        findFirst: jest.fn().mockResolvedValue({ id: 'tm-1', role: 'OWNER' }),
      },
      siteMembership: {
        findFirst: jest.fn().mockResolvedValue({ id: 'sm-1' }),
      },
      site: {
        findFirst: jest.fn().mockResolvedValue({ id: siteId }),
      },
      invoice: {
        findFirst: jest.fn().mockResolvedValue({
          id: invoiceId,
          tenant_id: tenantId,
          site_id: siteId,
          legal_entity_id: 'le-1',
          workshop_order_id: 'wo-1',
          sales_order_id: null,
          is_credit_note: false,
          tax_mode: 'STANDARD',
          status: 'ISSUED',
          total_gross: new Prisma.Decimal('120.00'),
          currency: 'EUR',
          date: new Date('2026-09-01T10:00:00.000Z'),
        }),
      },
      cashRegister: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'u-1' }) },
      legalEntity: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'le-1',
          country_iso: 'AT',
          rksv_mode: RksvMode.REQUIRED_ACP_RKSV,
        }),
      },
      payment: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'pay-1',
          tenant_id: tenantId,
          invoice_id: invoiceId,
          fiscal_receipts: [
            {
              id: 'fr-open',
              provider_receipt_id: 'prov-fr-open',
              request_body: {},
              fiscal_register_id: 'reg-1',
              receipt_type: FiscalReceiptType.NORMAL,
              state: FiscalReceiptState.PENDING,
            },
          ],
        }),
      },
      $transaction: transactionMock,
    } as unknown as PrismaService;
    const provider = new FiskalySignAtHttpAdapter(null);
    const signSpy = jest.spyOn(provider, 'signReceipt');
    const retrieveSpy = jest.spyOn(provider, 'retrieveReceipt');
    const { service } = createService(prisma, { provider });

    await expect(
      service.reconcileSettlement(invoiceId, {
        idempotencyKey: '00000000-0000-4000-8000-0000000000c7',
      }),
    ).rejects.toMatchObject({
      status: 422,
      response: expect.objectContaining({
        code: SETTLEMENT_ERROR_CODES.ACP_RKSV_UNAVAILABLE,
      }),
    });
    expect(transactionMock).not.toHaveBeenCalled();
    expect(signSpy).not.toHaveBeenCalled();
    expect(retrieveSpy).not.toHaveBeenCalled();
  });
});

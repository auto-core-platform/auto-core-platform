import { describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  assertEstimateApprovedOrAcknowledged,
  ESTIMATE_NOT_APPROVED_CODE,
  ESTIMATE_OVERRIDE_AUDIT_SOURCE,
} from './workshop-estimate-approval-gate.js';

type Version = { status: string; approvals?: { decided_at: Date }[] };
type Payer = { limitCents: number; recordedAt: Date };

function order(limitCents: number, payer?: Payer) {
  return {
    approval_limit_cents: limitCents,
    payer_approval_date: payer?.recordedAt ?? null,
    payer_approval_limit_cents: payer?.limitCents ?? null,
    payer_approval_recorded_at: payer?.recordedAt ?? null,
    site_id: 'site-1',
    tasks: [
      {
        cost_bearer: 'CUSTOMER',
        line_items: [
          {
            id: 'line-1',
            type: 'LABOR',
            quantity: new Prisma.Decimal(1),
            unit_price: new Prisma.Decimal(100),
            tax_rate: new Prisma.Decimal(20),
          },
        ],
      },
    ],
  };
}

function buildTx(options: {
  versions?: Version[] | null;
  acknowledged?: boolean;
  /** The order with its intake approval limit and one labor line of 120.00 gross. */
  limitCents?: number;
  payer?: Payer;
}) {
  const auditCreate = vi.fn().mockResolvedValue({});
  const estimateFind = vi.fn().mockResolvedValue(
    options.versions === null || options.versions === undefined
      ? null
      : {
          estimate_number: 'KV-2026-0004',
          site_id: 'site-1',
          versions: options.versions,
        },
  );
  const auditFind = vi
    .fn()
    .mockResolvedValue(options.acknowledged ? { id: 'audit-1' } : null);
  const tx = {
    workshopEstimate: { findFirst: estimateFind },
    auditLog: { findFirst: auditFind, create: auditCreate },
    // AUT-3871: an approved version without a snapshot has nothing to compare the order with.
    workshopEstimateVersion: {
      findFirst: vi.fn().mockResolvedValue({ snapshot: null }),
    },
    workshopOrder: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          options.limitCents === undefined
            ? null
            : order(options.limitCents, options.payer),
        ),
    },
    site: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ legal_entity: { country_iso: 'AT' } }),
    },
    financeSettings: { findFirst: vi.fn().mockResolvedValue(null) },
    revenueGroup: { findMany: vi.fn().mockResolvedValue([]) },
  } as unknown as Prisma.TransactionClient;
  return { tx, estimateFind, auditFind, auditCreate };
}

const base = { tenantId: 'tenant-1', orderId: 'order-1' };

describe('assertEstimateApprovedOrAcknowledged', () => {
  it('passes orders without an estimate', async () => {
    const { tx, estimateFind } = buildTx({ versions: null });
    await expect(
      assertEstimateApprovedOrAcknowledged(tx, base),
    ).resolves.toBeUndefined();
    expect(estimateFind).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', workshop_order_id: 'order-1' },
      }),
    );
  });

  it('passes when a version was approved', async () => {
    const { tx, auditCreate } = buildTx({
      versions: [{ status: 'SENT' }, { status: 'APPROVED' }],
    });
    await assertEstimateApprovedOrAcknowledged(tx, base);
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it.each(['DRAFT', 'SENT', 'DECLINED'])(
    'blocks a %s estimate without reason and names it',
    async (status) => {
      const { tx, auditCreate } = buildTx({ versions: [{ status }] });
      const error = await assertEstimateApprovedOrAcknowledged(tx, {
        ...base,
        overrideReason: '   ',
      }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: ESTIMATE_NOT_APPROVED_CODE,
        estimateNumber: 'KV-2026-0004',
        estimateStatus: status,
      });
      expect(auditCreate).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['passes a draft estimate within the intake limit', 'DRAFT', 12000, true],
    ['blocks a draft estimate above the intake limit', 'DRAFT', 11999, false],
    ['blocks a sent estimate although within the limit', 'SENT', 12000, false],
  ])('%s (AUT-3894)', async (_name, status, limitCents, passes) => {
    const { tx, auditCreate } = buildTx({
      versions: [{ status }],
      limitCents,
    });
    const result = assertEstimateApprovedOrAcknowledged(tx, base);
    await (passes
      ? expect(result).resolves.toBeUndefined()
      : expect(result).rejects.toBeInstanceOf(ConflictException));
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it.each([
    ['blocks a KVA declined after the payer approval', '2026-12-02', false],
    ['passes an approval recorded after the decline', '2026-12-04', true],
  ])('%s (AUT-4588)', async (_name, recordedOn, passes) => {
    const { tx, auditCreate } = buildTx({
      versions: [
        {
          status: 'DECLINED',
          approvals: [{ decided_at: new Date('2026-12-03T10:00:00.000Z') }],
        },
      ],
      limitCents: 1,
      payer: { limitCents: 50000, recordedAt: new Date(recordedOn) },
    });
    const result = assertEstimateApprovedOrAcknowledged(tx, base);
    await (passes
      ? expect(result).resolves.toBeUndefined()
      : expect(result).rejects.toBeInstanceOf(ConflictException));
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it('records reason and user in the audit trail when proceeding', async () => {
    const { tx, auditCreate } = buildTx({ versions: [{ status: 'DRAFT' }] });
    await assertEstimateApprovedOrAcknowledged(tx, {
      ...base,
      overrideReason: ' Kunde mündlich einverstanden ',
      actor: { userId: 'user-1', email: 'a@example.test', role: 'SALES' },
    });
    expect(auditCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 'tenant-1',
        entity_type: 'WorkshopOrder',
        entity_id: 'order-1',
        actor_user_id: 'user-1',
        source: ESTIMATE_OVERRIDE_AUDIT_SOURCE,
        after: {
          reason: 'Kunde mündlich einverstanden',
          estimate_number: 'KV-2026-0004',
          estimate_status: 'DRAFT',
        },
      }),
    });
  });

  it('does not ask again once a reason was recorded for the order', async () => {
    const { tx, auditCreate } = buildTx({
      versions: [{ status: 'SENT' }],
      acknowledged: true,
    });
    await assertEstimateApprovedOrAcknowledged(tx, base);
    expect(auditCreate).not.toHaveBeenCalled();
  });

  it('records a new reason and user even if the order was acknowledged before', async () => {
    const { tx, auditCreate } = buildTx({
      versions: [{ status: 'SENT' }],
      acknowledged: true,
    });
    await assertEstimateApprovedOrAcknowledged(tx, {
      ...base,
      overrideReason: 'Zweite Begründung',
      actor: { userId: 'user-2', email: 'b@example.test', role: 'SALES' },
    });
    expect(auditCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 'tenant-1',
        entity_id: 'order-1',
        actor_user_id: 'user-2',
        after: expect.objectContaining({ reason: 'Zweite Begründung' }),
      }),
    });
  });
});

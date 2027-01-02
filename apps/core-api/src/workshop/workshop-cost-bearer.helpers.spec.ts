import { describe, expect, it, vi, type Mock } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { CostBearer, Prisma } from '@prisma/client';
import {
  assertSplitInvoicingAllowedFor,
  assertTaskPayerChange,
  assertWarrantyClaimBelongsToOrder,
  customerSharePctFor,
  SPLIT_INVOICING_DISABLED_CODE,
} from './workshop-cost-bearer.helpers.js';

function txWith(flag: boolean | null, claim: unknown = null) {
  return {
    financeSettings: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          flag === null ? null : { split_invoicing_enabled: flag },
        ),
    },
    warrantyClaim: { findFirst: vi.fn().mockResolvedValue(claim) },
  } as unknown as Prisma.TransactionClient & {
    financeSettings: { findFirst: Mock };
    warrantyClaim: { findFirst: Mock };
  };
}

describe('workshop-cost-bearer.helpers', () => {
  describe('assertSplitInvoicingAllowedFor', () => {
    it('lets CUSTOMER and empty bearers through without reading the flag', async () => {
      const tx = txWith(false);
      await assertSplitInvoicingAllowedFor(tx, 't', [
        undefined,
        null,
        CostBearer.CUSTOMER,
      ]);
      expect(tx.financeSettings.findFirst).not.toHaveBeenCalled();
    });

    it('rejects another bearer while the flag is OFF or the settings row is missing', async () => {
      for (const flag of [false, null]) {
        await expect(
          assertSplitInvoicingAllowedFor(txWith(flag), 't', [
            CostBearer.WARRANTY,
          ]),
        ).rejects.toMatchObject({
          response: { code: SPLIT_INVOICING_DISABLED_CODE },
        });
      }
      await expect(
        assertSplitInvoicingAllowedFor(txWith(false), 't', [
          CostBearer.INTERNAL,
        ]),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('allows another bearer when the flag is ON', async () => {
      await expect(
        assertSplitInvoicingAllowedFor(txWith(true), 't', [
          CostBearer.GOODWILL,
        ]),
      ).resolves.toBeUndefined();
    });
  });

  describe('assertWarrantyClaimBelongsToOrder', () => {
    it('ignores an empty claim id', async () => {
      const tx = txWith(true);
      await assertWarrantyClaimBelongsToOrder(tx, 't', 'wo', null);
      expect(tx.warrantyClaim.findFirst).not.toHaveBeenCalled();
    });

    it('scopes the claim lookup to tenant and order and 404s a foreign claim', async () => {
      const tx = txWith(true, null);
      await expect(
        assertWarrantyClaimBelongsToOrder(tx, 't', 'wo', 'claim-x'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(tx.warrantyClaim.findFirst).toHaveBeenCalledWith({
        where: { id: 'claim-x', tenant_id: 't', workshop_order_id: 'wo' },
        select: { id: true },
      });
    });

    it('accepts a claim of the same order', async () => {
      await expect(
        assertWarrantyClaimBelongsToOrder(
          txWith(true, { id: 'claim-1' }),
          't',
          'wo',
          'claim-1',
        ),
      ).resolves.toBeUndefined();
    });
  });

  describe('customerSharePctFor', () => {
    it('keeps the share for GOODWILL only', () => {
      expect(customerSharePctFor(CostBearer.GOODWILL, 30)?.toFixed(2)).toBe(
        '30.00',
      );
      expect(customerSharePctFor(CostBearer.WARRANTY, 30)).toBeNull();
      expect(customerSharePctFor(CostBearer.GOODWILL, null)).toBeNull();
      expect(customerSharePctFor(null, 30)).toBeNull();
    });
  });

  describe('assertTaskPayerChange on a customer task (AUT-4587)', () => {
    const change = (paidLine: { id: string } | null) =>
      assertTaskPayerChange(
        {
          workshopTask: {
            findFirst: vi.fn().mockResolvedValue({
              cost_bearer: CostBearer.CUSTOMER,
              payer_customer_id: null,
            }),
          },
          workshopTaskLineItem: {
            findFirst: vi.fn().mockResolvedValue(paidLine),
          },
          customer: { findFirst: vi.fn().mockResolvedValue({ id: 'maker' }) },
          invoiceItem: { findFirst: vi.fn().mockResolvedValue(null) },
        } as never,
        't',
        'task-1',
        { payerCustomerId: 'maker' },
      );

    it('takes a payer for goodwill or warranty lines', async () => {
      await expect(change({ id: 'line-1' })).resolves.toBeUndefined();
    });

    it('refuses a payer without such a line', async () => {
      await expect(change(null)).rejects.toThrow(
        'Only warranty and goodwill work has a payer of its own',
      );
    });
  });
});

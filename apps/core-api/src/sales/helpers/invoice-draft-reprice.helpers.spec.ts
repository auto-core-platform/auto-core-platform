import { describe, expect, it, vi } from 'vitest';
import { DiscountType, PriceSource, Prisma } from '@prisma/client';
import { groupPricingDb } from '../../parts-pricing/group-db.spec.support.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { CreateInvoiceItemDto } from '../dto/create-invoice.dto.js';
import { repriceDraftItems } from './invoice-draft-reprice.helpers.js';
import {
  buildFormattedInvoiceItems,
  type ExistingDraftItemDiscountSource,
} from './invoice-line-items.helpers.js';
import { fakePrisma } from './prisma-fake.spec.support.js';

const prisma = fakePrisma<
  Pick<PrismaService, 'catalogItem' | 'workshopTaskLineItem'>
>({
  catalogItem: { findMany: vi.fn().mockResolvedValue([{ id: 'part-1' }]) },
  workshopTaskLineItem: { findMany: vi.fn().mockResolvedValue([]) },
});

const item = (patch: Partial<CreateInvoiceItemDto> = {}) => ({
  catalogItemId: 'part-1',
  description: 'Filter',
  quantity: 1,
  unitPrice: 50,
  taxRate: 20,
  priceSource: PriceSource.GROUP_RULE,
  ...patch,
});

const stored: ExistingDraftItemDiscountSource = {
  catalog_item_id: 'part-1',
  description: 'Filter',
  unit_price: new Prisma.Decimal(50),
  tax_rate: new Prisma.Decimal(20),
  line_discount_type: DiscountType.PERCENTAGE,
  line_discount_value: new Prisma.Decimal(10),
  price_source: PriceSource.GROUP_RULE,
  price_group_code: 'WERK',
  price_rule_id: 'rule-WERK',
  price_rule_name: 'Rule WERK',
};

async function save(
  items: CreateInvoiceItemDto[],
  existing: ExistingDraftItemDiscountSource[],
) {
  const db = groupPricingDb({ customers: { c1: 'WERK' } });
  const priced = await repriceDraftItems(
    db,
    'tenant-1',
    { customerId: 'c1' },
    items,
    existing,
  );
  const { formattedItems, totalNet } = await buildFormattedInvoiceItems(
    prisma,
    'tenant-1',
    priced,
    { existingItems: existing },
  );
  return {
    totalNet: totalNet.toFixed(2),
    lines: formattedItems.map((line) => ({
      unit: Number(line.unit_price),
      discount: Number(line.line_discount_value ?? 0),
      source: line.price_source,
      group: line.price_group_code,
      rule: line.price_rule_name,
    })),
  };
}

const groupLine = {
  unit: 50,
  discount: 10,
  source: PriceSource.GROUP_RULE,
  group: 'WERK',
  rule: 'Rule WERK',
};

describe('saving a sales invoice draft (AUT-4354)', () => {
  it('prices a new part line by the group', async () => {
    expect(await save([item()], [])).toEqual({
      totalNet: '45.00',
      lines: [groupLine],
    });
  });

  it('prices a second line of an article already on the draft', async () => {
    expect(await save([item(), item()], [stored])).toEqual({
      totalNet: '90.00',
      lines: [groupLine, groupLine],
    });
  });

  it('keeps price, discount and reason of an unchanged stored line', async () => {
    const resent = item({ priceSource: PriceSource.MANUAL });
    expect((await save([resent], [stored])).lines).toEqual([groupLine]);
  });

  it('stores a typed price on a stored line as manual, without the group discount', async () => {
    expect(await save([item({ unitPrice: 40 })], [stored])).toEqual({
      totalNet: '40.00',
      lines: [
        {
          unit: 40,
          discount: 0,
          source: PriceSource.MANUAL,
          group: null,
          rule: null,
        },
      ],
    });
  });

  it('keeps the discount of a line that was manual already', async () => {
    const manual = { ...stored, price_source: PriceSource.MANUAL };
    const saved = await save([item({ unitPrice: 40 })], [manual]);
    expect(saved.lines[0]).toMatchObject({ unit: 40, discount: 10 });
  });

  it('keeps a price typed before the first save', async () => {
    const typed = item({ unitPrice: 40, priceSource: PriceSource.MANUAL });
    expect(await save([typed], [])).toEqual({
      totalNet: '40.00',
      lines: [expect.objectContaining({ source: PriceSource.MANUAL })],
    });
  });

  // What the editor sends is what the user saw, whatever was typed before (AUT-4354).
  it.each([
    [DiscountType.FLAT_AMOUNT, 10, '40.00', PriceSource.MANUAL],
    [DiscountType.PERCENTAGE, 10, '45.00', PriceSource.GROUP_RULE],
  ])(
    'compares type and value of a sent discount (%s %d, AUT-3341)',
    async (lineDiscountType, lineDiscountValue, total, source) => {
      const result = await save(
        [item({ lineDiscountType, lineDiscountValue })],
        [stored],
      );
      expect(result.totalNet).toBe(total);
      expect(result.lines[0]).toMatchObject({ discount: 10, source });
    },
  );

  it.each([
    [
      'sent',
      { lineDiscountType: DiscountType.PERCENTAGE, lineDiscountValue: 10 },
    ],
    ['stored', {}],
  ])(
    'refuses a %s discount on a deduction line (AUT-3341)',
    async (_case, discount) => {
      const deduction = item({
        unitPrice: -20,
        priceSource: PriceSource.MANUAL,
        ...discount,
      });
      const manual = { ...stored, price_source: PriceSource.MANUAL };
      await expect(save([deduction], [manual])).rejects.toMatchObject({
        response: { code: 'INVOICE_DISCOUNT_INVALID' },
      });
    },
  );

  it.each([
    ['50,0 → 50,5', 50.5, null, 0, '50.50', 'MANUAL'],
    ['5 → 50', 50, 10, 10, '45.00', 'GROUP_RULE'],
  ])(
    'stores the total the editor showed after typing %s',
    async (_typed, unitPrice, sent, discount, total, source) => {
      const result = await save(
        [
          item({
            unitPrice,
            lineDiscountType: sent ? DiscountType.PERCENTAGE : null,
            lineDiscountValue: sent,
          }),
        ],
        [stored],
      );
      expect(result.totalNet).toBe(total);
      expect(result.lines[0]).toMatchObject({ discount, source });
    },
  );

  it('refuses a sent discount above 100 percent', async () => {
    await expect(
      save(
        [
          item({
            lineDiscountType: DiscountType.PERCENTAGE,
            lineDiscountValue: 101,
          }),
        ],
        [stored],
      ),
    ).rejects.toMatchObject({
      response: { code: 'INVOICE_DISCOUNT_INVALID' },
    });
  });

  it('keeps the discount entered on a new line that has its own price (AUT-3341)', async () => {
    const typed = item({
      priceSource: PriceSource.MANUAL,
      lineDiscountType: DiscountType.PERCENTAGE,
      lineDiscountValue: 10,
    });
    expect(await save([typed], [])).toEqual({
      totalNet: '45.00',
      lines: [expect.objectContaining({ discount: 10 })],
    });
  });
});

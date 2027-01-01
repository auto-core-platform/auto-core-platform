import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { beforeAll, describe, expect, it, jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import {
  inspectPdf,
  installTypst,
} from '../../pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../../pdf-typst/typst-renderer.js';
import { CatalogItemDefaultLocationService } from '../../inventory/catalog-item-default-location.service.js';
import { SalesOrderDocumentService } from './sales-order-document.service.js';
import type { SalesOrderDocumentKind } from './sales-order-document.content.js';

const d = (value: number) => new Prisma.Decimal(value);
const INTERNAL_NOTE = 'INTERN Kunde zahlt schlecht';

const item = (overrides: Record<string, unknown> = {}) => ({
  id: 'line-1',
  catalog_item_id: 'item-1',
  catalog_item: { sku: 'BB-100', unit: 'pcs' },
  is_labor: false,
  description: 'Bremsbelag vorne',
  quantity: d(2),
  unit_price: d(50),
  total: d(90),
  tax_rate: d(20),
  line_discount_type: 'PERCENTAGE',
  line_discount_value: d(10),
  picks: [],
  reservations: [],
  ...overrides,
});

const order = (overrides: Record<string, unknown> = {}) => ({
  id: 'order-1',
  order_number: 'SO-2026-0149',
  status: 'CONFIRMED',
  site_id: 'site-1',
  createdAt: new Date('2026-03-02T09:00:00Z'),
  show_parts_discount: null,
  loaner_fee_booking: null,
  invoice: null,
  delivery: null,
  // Present on the record; no document may print it.
  notes: INTERNAL_NOTE,
  customer: {
    type: 'PRIVATE',
    company_name: null,
    first_name: 'Ada',
    last_name: 'Lovelace',
    salutation: null,
    title: null,
    title_suffix: null,
    address_street: 'Kundenstraße 2',
    address_zip: '1020',
    address_city: 'Wien',
    address_country: 'AT',
    vat_id: null,
    preferred_language: null,
  },
  vehicle: { make: 'VW', model: 'Golf', plate: 'W-123AB', vin: null },
  site: {
    name: 'Wien',
    legal_entity: {
      id: 'le-1',
      name: 'Autohaus Muster GmbH',
      country_iso: 'AT',
      address_street: 'Werkstraße 1',
      address_line2: null,
      address_zip: '1010',
      address_city: 'Wien',
      phone: '+43 1 2345',
      email: 'office@muster.test',
      vat_id: 'ATU12345678',
    },
  },
  items: [
    item(),
    item({
      id: 'line-2',
      catalog_item_id: 'item-2',
      catalog_item: { sku: 'OF-200', unit: 'pcs' },
      description: 'Ölfilter',
      quantity: d(1),
      unit_price: d(20),
      total: d(20),
      line_discount_type: null,
      line_discount_value: null,
    }),
    item({
      id: 'line-3',
      catalog_item_id: null,
      catalog_item: null,
      is_labor: true,
      description: 'Montage',
      quantity: d(1),
      unit_price: d(40),
      total: d(40),
      line_discount_type: null,
      line_discount_value: null,
    }),
  ],
  ...overrides,
});

const stockRow = (catalogItemId: string, code: string) => ({
  catalog_item_id: catalogItemId,
  location_id: `loc-${code}`,
  quantity_on_hand: d(10),
  quantity_reserved: d(0),
  location: { code },
});

function setup(found: ReturnType<typeof order> | null) {
  const findFirst = jest.fn<(args: object) => Promise<unknown>>();
  findFirst.mockResolvedValue(found);
  const findStock = jest.fn<(args: object) => Promise<unknown>>();
  findStock.mockResolvedValue([
    stockRow('item-1', 'R-09-9'),
    stockRow('item-2', 'A-01-1'),
  ]);
  const findDefaults = jest.fn<(args: object) => Promise<unknown>>();
  findDefaults.mockResolvedValue([]);
  const findLocation = jest.fn();
  const prisma = {
    catalogItemDefaultLocation: { findMany: findDefaults },
    storageLocation: { findFirst: findLocation },
    salesOrder: { findFirst },
    inventoryStock: { findMany: findStock },
    tenant: {
      findFirst: jest
        .fn<() => Promise<object>>()
        .mockResolvedValue({ default_locale: 'de' }),
    },
    $transaction: (run: (tx: object) => unknown) =>
      run({
        documentBrandProfile: {
          findFirst: jest.fn<() => Promise<null>>().mockResolvedValue(null),
        },
      }),
  };
  const service = new SalesOrderDocumentService(
    prisma as never,
    { getTenantId: () => Promise.resolve('tenant-a') } as never,
    { listAuthorizedSiteIds: () => Promise.resolve(['site-1']) } as never,
    new CatalogItemDefaultLocationService(
      prisma as never,
      {} as never,
      {} as never,
    ),
    {} as never,
    new TypstRenderer(),
  );
  return { service, findFirst, findStock, findDefaults, findLocation };
}

const textOf = async (pdf: Buffer) =>
  (await inspectPdf(pdf)).pages.map((page) => page.text).join(' ');

const KINDS: SalesOrderDocumentKind[] = [
  'pick-list',
  'delivery-note',
  'order-confirmation',
];

describe('SalesOrderDocumentService (AUT-3371)', () => {
  beforeAll(() => {
    installTypst();
  }, 180_000);

  it.each(KINDS)(
    'renders the %s with company header and order number, never the internal notes',
    async (kind) => {
      const { service, findFirst } = setup(order());
      const { filename, pdf } = await service.render('order-1', kind);
      const text = await textOf(pdf);

      expect(filename).toBe(`${kind}-SO-2026-0149.pdf`);
      expect(text).toContain('Autohaus Muster GmbH');
      expect(text).toContain('Werkstraße 1');
      expect(text).toContain('ATU12345678');
      expect(text).toContain('SO-2026-0149');
      expect(text).toContain('Ada Lovelace');
      expect(text).not.toContain('INTERN');
      const [[args]] = findFirst.mock.calls as unknown as [
        [{ select: Record<string, unknown> }],
      ];
      expect(args.select).not.toHaveProperty('notes');
    },
  );

  it('prints the pick list with bins in bin order, the scanner code and no labor or prices', async () => {
    const { service } = setup(order());
    const text = await textOf(
      (await service.render('order-1', 'pick-list')).pdf,
    );

    expect(text).toContain('Kommissionierschein');
    expect(text).toContain('S:SO-2026-0149');
    expect(text.indexOf('A-01-1')).toBeGreaterThan(-1);
    expect(text.indexOf('A-01-1')).toBeLessThan(text.indexOf('R-09-9'));
    expect(text).not.toContain('Montage');
    expect(text).not.toContain('€');
  });

  it.each([
    { bin: 'fully reserved', need: 5 },
    { bin: 'partly reserved', need: 3 },
  ])(
    'names the bin of the parts the order reserved itself when it is $bin (AUT-3363)',
    async ({ need }) => {
      const reserved = item({
        quantity: d(need),
        reservations: [
          {
            catalog_item_id: 'item-1',
            location_id: 'loc-R-12',
            quantity: d(need),
          },
        ],
      });
      const { service, findStock } = setup(order({ items: [reserved] }));
      findStock.mockResolvedValue([
        {
          ...stockRow('item-1', 'R-12'),
          quantity_on_hand: d(5),
          quantity_reserved: d(need),
        },
      ]);

      const text = await textOf(
        (await service.render('order-1', 'pick-list')).pdf,
      );

      expect(text).toMatch(
        new RegExp(`R-12\\s+BB-100\\s+Bremsbelag vorne\\s+${need}`),
      );
      expect(text).not.toMatch(/–\s+BB-100/);
    },
  );

  it('loads the default bins of all articles in one query', async () => {
    const { service, findDefaults, findLocation } = setup(order());

    await service.render('order-1', 'pick-list');

    expect(findDefaults).toHaveBeenCalledTimes(1);
    expect(findDefaults.mock.calls[0]?.[0]).toMatchObject({
      where: {
        tenant_id: 'tenant-a',
        site_id: 'site-1',
        catalog_item_id: { in: ['item-1', 'item-2'] },
        warehouse_root_id: null,
      },
    });
    expect(findLocation).not.toHaveBeenCalled();
  });

  it.each([
    ['order-confirmation', true],
    ['delivery-note', true],
    ['pick-list', false],
  ] as const)(
    "the %s shows the customer's order number: %s (AUT-4910)",
    async (kind, shown) => {
      const { service, findFirst } = setup(
        order({ payer_order_number: 'PO-4910' }),
      );

      const text = await textOf((await service.render('order-1', kind)).pdf);

      expect(text.includes('PO-4910')).toBe(shown);
      expect(text.includes('Ihre Bestellnummer')).toBe(shown);
      expect(findFirst.mock.calls[0]?.[0]).toMatchObject({
        select: { payer_order_number: true },
      });
    },
  );

  it('prints the delivery note without prices or labor', async () => {
    const { service, findStock } = setup(order());
    const text = await textOf(
      (await service.render('order-1', 'delivery-note')).pdf,
    );

    expect(text).toContain('Lieferschein');
    expect(text).toContain('Bremsbelag vorne');
    expect(text).toContain('2 Stk');
    expect(text).not.toContain('Montage');
    expect(text).not.toContain('€');
    expect(findStock).not.toHaveBeenCalled();
  });

  describe('of a handed over order (AUT-4530)', () => {
    const delivery = {
      delivery_number: 'LS-2026-000123',
      delivery_date: new Date('2026-12-31T00:00:00.000Z'),
      picked_up_by: 'Eva Abholer',
      lines: [
        {
          part_number: 'BB-100',
          description: 'Bremsbelag wie übergeben',
          quantity: d(4),
          unit: 'pcs',
        },
        {
          part_number: null,
          description: 'Montage',
          quantity: d(1),
          unit: null,
        },
      ],
    };

    // Later steps change the status; the note stays printable.
    it.each(['DELIVERED', 'INVOICED', 'CANCELLED'])(
      'prints the numbered note with every frozen line and no price while %s',
      async (status) => {
        const { service, findFirst } = setup(order({ status, delivery }));
        const { filename, pdf } = await service.render(
          'order-1',
          'delivery-note',
        );
        const text = await textOf(pdf);

        expect(filename).toBe('delivery-note-LS-2026-000123.pdf');
        expect(text).toContain('Lieferschein LS-2026-000123');
        expect(text).toContain('SO-2026-0149');
        expect(text).toContain('31.12.2026');
        expect(text).toContain('Eva Abholer');
        expect(text).toContain('Bremsbelag wie übergeben');
        expect(text).toContain('4 Stk');
        expect(text).toContain('Montage');
        expect(text).not.toContain('Bremsbelag vorne');
        expect(text).not.toContain('€');
        const [[args]] = findFirst.mock.calls as unknown as [
          [{ select: { delivery: { select: { lines: object } } } }],
        ];
        expect(JSON.stringify(args.select.delivery.select.lines)).not.toMatch(
          /price|amount|discount/,
        );
      },
    );

    it.each(['pick-list', 'order-confirmation'] as const)(
      'refuses the %s',
      async (kind) => {
        const error = await setup(order({ status: 'DELIVERED', delivery }))
          .service.render('order-1', kind)
          .catch((e: unknown) => e);
        expect((error as ConflictException).getResponse()).toMatchObject({
          code: 'SALES_ORDER_ALREADY_DELIVERED',
        });
      },
    );
  });

  it('prints the order confirmation with line discount, net, VAT and total', async () => {
    const { service } = setup(order());
    const text = await textOf(
      (await service.render('order-1', 'order-confirmation')).pdf,
    );

    expect(text).toContain('Auftragsbestätigung');
    expect(text).toContain('Montage');
    expect(text).toContain('10 %');
    // Net 90 + 20 + 40, VAT 20 %.
    expect(text).toMatch(/Summe netto\s+€\s*150,00/);
    expect(text).toMatch(/Umsatzsteuer\s+€\s*30,00/);
    expect(text).toMatch(/Gesamtbetrag\s+€\s*180,00/);
  });

  it('shows the discounted unit price instead of the parts discount when the customer hides it', async () => {
    const { service } = setup(order({ show_parts_discount: false }));
    const text = await textOf(
      (await service.render('order-1', 'order-confirmation')).pdf,
    );

    expect(text).not.toContain('10 %');
    expect(text).toMatch(/€\s*45,00/);
  });

  it('keeps up to four decimals of a discounted unit price, so it matches the invoice', async () => {
    const hidden = order({
      show_parts_discount: false,
      items: [item({ quantity: d(100), unit_price: d(0.35), total: d(31.5) })],
    });

    const text = await textOf(
      (await setup(hidden).service.render('order-1', 'order-confirmation')).pdf,
    );

    expect(text).toMatch(/€\s*0,315/);
    expect(text).toMatch(/€\s*31,50/);
    expect(text).not.toContain('10 %');
  });

  it('hides the discount of a labor line too, as the invoice does', async () => {
    const labor = item({
      is_labor: true,
      catalog_item_id: null,
      catalog_item: null,
      description: 'Montage',
    });
    const found = order({ show_parts_discount: false, items: [labor] });

    const text = await textOf(
      (await setup(found).service.render('order-1', 'order-confirmation')).pdf,
    );

    expect(text).not.toContain('10 %');
    expect(text).toMatch(/€\s*45,00/);
  });

  it('labels the VAT ID by the country of the seller', async () => {
    const german = order();
    german.site.legal_entity.country_iso = 'DE';
    german.site.legal_entity.vat_id = 'DE123456789';

    const text = await textOf(
      (await setup(german).service.render('order-1', 'delivery-note')).pdf,
    );

    expect(text).toContain('USt-IdNr.: DE123456789');
  });

  it("writes customer documents in the customer's language and the pick list in the tenant's", async () => {
    const english = order();
    english.customer.preferred_language = 'en' as never;
    const { service } = setup(english);

    const note = await service.render('order-1', 'delivery-note');
    const picks = await service.render('order-1', 'pick-list');

    expect(await textOf(note.pdf)).toContain('Delivery note');
    expect(await textOf(picks.pdf)).toContain('Kommissionierschein');
  });

  it("reads only the caller's tenant and sites and answers 404 for any other order", async () => {
    const { service, findFirst } = setup(null);

    await expect(service.render('order-9', 'delivery-note')).rejects.toThrow(
      NotFoundException,
    );
    expect(findFirst.mock.calls[0]?.[0]).toMatchObject({
      where: {
        id: 'order-9',
        tenant_id: 'tenant-a',
        site_id: { in: ['site-1'] },
      },
    });
  });

  const rejected = async (
    found: ReturnType<typeof order>,
    kind: SalesOrderDocumentKind,
  ) => {
    const error = await setup(found)
      .service.render('order-1', kind)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnprocessableEntityException);
    return (error as UnprocessableEntityException).getResponse();
  };

  it.each(KINDS)('refuses the %s of a cancelled order', async (kind) => {
    await expect(
      rejected(order({ status: 'CANCELLED' }), kind),
    ).resolves.toMatchObject({ code: 'SALES_ORDER_CANCELLED' });
  });

  it.each(KINDS)('refuses the %s of a quote (AUT-3370)', async (kind) => {
    const error = await setup(order({ status: 'QUOTE' }))
      .service.render('order-1', kind)
      .catch((e: unknown) => e);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'SALES_QUOTE_NOT_ORDER',
    });
  });

  it('refuses the pick list of an invoiced order', async () => {
    await expect(
      rejected(order({ status: 'INVOICED' }), 'pick-list'),
    ).resolves.toMatchObject({ code: 'SALES_PICK_ORDER_CLOSED' });
  });

  it('refuses the pick list once a draft invoice exists, not the other documents', async () => {
    const drafted = order({ invoice: { id: 'inv-1' } });

    await expect(rejected(drafted, 'pick-list')).resolves.toMatchObject({
      code: 'SALES_PICK_ORDER_CLOSED',
    });
    await expect(
      setup(drafted).service.render('order-1', 'delivery-note'),
    ).resolves.toMatchObject({ filename: 'delivery-note-SO-2026-0149.pdf' });
  });

  it.each(KINDS)('refuses the %s of an order without lines', async (kind) => {
    await expect(rejected(order({ items: [] }), kind)).resolves.toMatchObject({
      code: 'SALES_ORDER_NO_ITEMS',
    });
  });
});

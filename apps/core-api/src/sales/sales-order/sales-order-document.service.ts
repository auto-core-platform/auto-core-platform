import {
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { LocationType, Prisma, SalesOrderStatus } from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import {
  loadTenantDefaultLocale,
  resolveCustomerDocumentLanguage,
} from '../../common/i18n/customer-document-language.js';
import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import { germanUnitLabel } from '../../common/i18n/inventory-unit-i18n.js';
import { createPdfTranslator } from '../../common/i18n/pdf-i18n.js';
import { findCountryPack } from '../../common/country-pack/country-pack.registry.js';
import { buildRecipientName } from '../../customer/customer-salutation.js';
import { DocumentBrandingAssetStorage } from '../../document-branding/document-branding-asset-storage.js';
import { CatalogItemDefaultLocationService } from '../../inventory/catalog-item-default-location.service.js';
import { formatAddressCountry } from '../../invoices/format-address-country.js';
import { resolveLegalEntityBrandingAndLogo } from '../../invoices/invoice-pdf-branding.helpers.js';
import {
  letterheadBranding,
  plainBranding,
} from '../../pdf-typst/typst-document.js';
import { TypstRenderer } from '../../pdf-typst/typst-renderer.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { DOCUMENT_LINE_ORDER } from '../helpers/document-line-order.js';
import {
  orderAlreadyDelivered,
  SALES_ORDER_CANCELLED_CODE,
  SALES_ORDER_CANCELLED_MESSAGE,
} from '../helpers/sales-order-cancel.helpers.js';
import {
  orderHasNoItems,
  salesOrderTotals,
} from '../helpers/sales-order-invoice.helpers.js';
import { assertNotSalesQuote } from '../helpers/sales-quote.helpers.js';
import { salesOrderBarcode } from './sales-order-barcode.js';
import {
  buildPickListRows,
  type PickListRow,
  type SalesOrderDocumentKind,
} from './sales-order-document.content.js';
import {
  buildSalesOrderDocument,
  type NumberedDelivery,
  type SalesOrderDocumentLine,
} from './sales-order-document.document.js';
import { openPickQuantity, type PickCandidate } from './sales-pick.helpers.js';

import Decimal = Prisma.Decimal;

/** The internal `notes` of the order are deliberately not selected: no document prints them. */
const ORDER_SELECT = {
  id: true,
  order_number: true,
  payer_order_number: true,
  status: true,
  site_id: true,
  createdAt: true,
  show_parts_discount: true,
  invoice: { select: { id: true } },
  loaner_fee_booking: { select: { fee_unit_price_cents: true } },
  customer: true,
  vehicle: {
    select: { make: true, model: true, plate: true, vin: true },
  },
  site: { select: { name: true, legal_entity: true } },
  items: {
    include: {
      catalog_item: { select: { sku: true, unit: true } },
      reservations: {
        select: { catalog_item_id: true, location_id: true, quantity: true },
      },
      picks: {
        include: { pick_location: { select: { code: true } } },
      },
    },
    orderBy: [...DOCUMENT_LINE_ORDER],
  },
  // The frozen lines without their prices: a delivery note prints none.
  delivery: {
    select: {
      delivery_number: true,
      delivery_date: true,
      picked_up_by: true,
      lines: {
        select: {
          part_number: true,
          description: true,
          quantity: true,
          unit: true,
        },
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
      },
    },
  },
} satisfies Prisma.SalesOrderSelect;

type Order = Prisma.SalesOrderGetPayload<{ select: typeof ORDER_SELECT }>;
type OrderItem = Order['items'][number];

export type SalesOrderPdf = { filename: string; pdf: Buffer };

function assertPrintable(order: Order, kind: SalesOrderDocumentKind): void {
  // The delivery decides, not the status: its note stays printable whatever happens to the order later.
  if (order.delivery) {
    if (kind !== 'delivery-note') throw orderAlreadyDelivered();
    return;
  }
  // A quote has its own PDF; it is no order to pick, deliver or confirm.
  assertNotSalesQuote(order.status);
  if (order.status === SalesOrderStatus.CANCELLED) {
    throw new UnprocessableEntityException({
      code: SALES_ORDER_CANCELLED_CODE,
      message: SALES_ORDER_CANCELLED_MESSAGE,
    });
  }
  const closedForPicking =
    order.status === SalesOrderStatus.INVOICED || order.invoice !== null;
  if (kind === 'pick-list' && closedForPicking) {
    throw new UnprocessableEntityException({
      code: 'SALES_PICK_ORDER_CLOSED',
      message: 'An invoiced sales order cannot be picked.',
    });
  }
  const lines =
    kind === 'order-confirmation'
      ? order.items
      : order.items.filter((item) => !item.is_labor);
  if (lines.length === 0) throw orderHasNoItems();
}

/** Labelled like on the invoice: by the seller's country. */
function vatLine(
  vatId: string | null,
  order: Order,
  locale: DisplayLanguage,
): string | null {
  if (!vatId) return null;
  const key =
    findCountryPack(order.site?.legal_entity?.country_iso)?.vatIdLabelKey ??
    'invoice.vatIdLabel';
  return `${createPdfTranslator(locale)(key)}: ${vatId}`;
}

function sellerLines(order: Order, locale: DisplayLanguage): string[] {
  const entity = order.site?.legal_entity;
  if (!entity) return [order.site?.name ?? ''];
  return [
    entity.name,
    entity.address_street,
    entity.address_line2,
    [entity.address_zip, entity.address_city].filter(Boolean).join(' '),
    entity.phone,
    entity.email,
    vatLine(entity.vat_id, order, locale),
  ].filter((line): line is string => Boolean(line));
}

function recipientLines(order: Order, locale: DisplayLanguage): string[] {
  const { customer } = order;
  return [
    buildRecipientName(customer, locale),
    customer.address_street,
    [customer.address_zip, customer.address_city].filter(Boolean).join(' '),
    formatAddressCountry(
      customer.address_country,
      order.site?.legal_entity?.country_iso,
      locale,
    ),
    vatLine(customer.vat_id, order, locale),
  ].filter((line): line is string => Boolean(line));
}

function vehicleLine({ vehicle }: Order): string | null {
  if (!vehicle) return null;
  return [vehicle.make, vehicle.model, vehicle.plate, vehicle.vin]
    .filter(Boolean)
    .join(' ');
}

/** The stored unit codes read as English already. */
function unitLabel(
  unit: string | null | undefined,
  locale: DisplayLanguage,
): string {
  if (!unit) return '';
  return locale === 'de' ? germanUnitLabel(unit) : unit;
}

type PrintedPrice = Pick<SalesOrderDocumentLine, 'unitPrice' | 'discount'>;

/** With the discount hidden every line shows its net price per unit instead, as on the invoice (AUT-4354). */
function printedPrice(
  item: OrderItem,
  showPartsDiscount: boolean,
): PrintedPrice {
  const {
    line_discount_type: type,
    line_discount_value: value,
    unit_price: unitPrice,
  } = item;
  if (!type || !value) return { unitPrice, discount: null };
  if (showPartsDiscount || item.quantity.isZero()) {
    return { unitPrice, discount: { type, value } };
  }
  return { unitPrice: item.total.div(item.quantity), discount: null };
}

function documentLine(
  item: OrderItem,
  showPartsDiscount: boolean,
  locale: DisplayLanguage,
): SalesOrderDocumentLine {
  return {
    sku: item.catalog_item?.sku ?? '',
    description: item.description,
    quantity: item.quantity.toString(),
    unit: unitLabel(item.catalog_item?.unit, locale),
    ...printedPrice(item, showPartsDiscount),
    taxRate: item.tax_rate,
    net: item.total,
  };
}

/** Every line as it was handed over, labor and fees included. */
function numberedDelivery(
  { delivery }: Order,
  locale: DisplayLanguage,
): NumberedDelivery | null {
  if (!delivery) return null;
  return {
    number: delivery.delivery_number,
    day: delivery.delivery_date,
    pickedUpBy: delivery.picked_up_by,
    lines: delivery.lines.map((line) => ({
      sku: line.part_number ?? '',
      description: line.description,
      quantity: line.quantity.toString(),
      unit: unitLabel(line.unit, locale),
    })),
  };
}

@Injectable()
export class SalesOrderDocumentService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly defaultLocations: CatalogItemDefaultLocationService,
    private readonly brandingStorage: DocumentBrandingAssetStorage,
    private readonly typst: TypstRenderer,
  ) {}

  /**
   * Renders a sales order document on demand; nothing is stored or booked. Scoped to the
   * tenant and the caller's sites. Customer documents follow the customer's language,
   * the pick list the tenant's.
   */
  async render(
    id: string,
    kind: SalesOrderDocumentKind,
  ): Promise<SalesOrderPdf> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const order = await this.prisma.salesOrder.findFirst({
      where: { id, tenant_id: tenantId, site_id: { in: siteIds } },
      select: ORDER_SELECT,
    });
    if (!order) throw new NotFoundException('Sales order not found');
    assertPrintable(order, kind);

    const tenantLocale = await loadTenantDefaultLocale(this.prisma, tenantId);
    const locale =
      kind === 'pick-list'
        ? tenantLocale
        : resolveCustomerDocumentLanguage(order.customer, tenantLocale);
    const { branding, logoPng } = await resolveLegalEntityBrandingAndLogo(
      this.prisma,
      this.brandingStorage,
      tenantId,
      order.site?.legal_entity?.id,
    );
    // AUT-4908: a deposit or core charge is on the documents, but nothing to fetch from a shelf.
    const goods = order.items.filter(
      (item) =>
        !item.is_labor && !(kind === 'pick-list' && item.linked_line_id),
    );
    const printed = kind === 'order-confirmation' ? order.items : goods;
    const totals = salesOrderTotals(
      order.items,
      order.loaner_fee_booking?.fee_unit_price_cents,
    );
    const document = buildSalesOrderDocument(
      tenantId,
      {
        kind,
        orderNumber: order.order_number,
        customerOrderNumber: order.payer_order_number,
        orderedAt: order.createdAt,
        printedAt: new Date(),
        scannerNumber: salesOrderBarcode(order.order_number).scanner_number,
        seller: sellerLines(order, locale),
        recipient: recipientLines(order, locale),
        vehicle: vehicleLine(order),
        branding: branding ? letterheadBranding(branding) : plainBranding(),
        logoPng,
        pickRows:
          kind === 'pick-list'
            ? await this.pickRows(tenantId, order, goods)
            : [],
        delivery: numberedDelivery(order, locale),
        lines: printed.map((item) =>
          documentLine(item, order.show_parts_discount !== false, locale),
        ),
        totals: {
          net: totals.totalNet,
          tax: totals.totalTax,
          rounding: totals.roundingAmount,
          gross: totals.totalGross,
        },
      },
      locale,
    );
    return {
      filename: `${kind}-${order.delivery?.delivery_number ?? order.order_number}.pdf`,
      pdf: await this.typst.render({ tenantId, ...document }),
    };
  }

  private async pickRows(
    tenantId: string,
    order: Order,
    goods: OrderItem[],
  ): Promise<PickListRow[]> {
    const itemIds = [
      ...new Set(
        goods.flatMap((item) =>
          item.catalog_item_id ? [item.catalog_item_id] : [],
        ),
      ),
    ];
    const siteId = order.site_id;
    const stocks =
      siteId && itemIds.length > 0
        ? await this.prisma.inventoryStock.findMany({
            where: {
              tenant_id: tenantId,
              site_id: siteId,
              catalog_item_id: { in: itemIds },
              quantity_on_hand: { gt: 0 },
              // The same bins a pick takes from.
              location: {
                type: LocationType.bin,
                is_system: false,
                deletedAt: null,
              },
            },
            select: {
              catalog_item_id: true,
              location_id: true,
              quantity_on_hand: true,
              quantity_reserved: true,
              location: { select: { code: true } },
            },
          })
        : [];
    // What this order reserved itself is still there for its own pick (AUT-3363).
    const own = new Map<string, Decimal>();
    for (const held of goods.flatMap((item) => item.reservations)) {
      const key = `${held.catalog_item_id}:${held.location_id}`;
      own.set(key, held.quantity.add(own.get(key) ?? 0));
    }
    const candidates = new Map<string, PickCandidate[]>();
    for (const stock of stocks) {
      const bins = candidates.get(stock.catalog_item_id) ?? [];
      bins.push({
        locationId: stock.location_id,
        code: stock.location.code,
        free: new Decimal(stock.quantity_on_hand)
          .minus(stock.quantity_reserved)
          .add(own.get(`${stock.catalog_item_id}:${stock.location_id}`) ?? 0),
      });
      candidates.set(stock.catalog_item_id, bins);
    }
    const defaultLocationIds = siteId
      ? await this.defaultLocations.lookupSiteWide(
          { tenantId, siteId },
          itemIds,
        )
      : new Map<string, string>();
    return buildPickListRows(
      goods.map((item) => {
        const open = item.picks.map((pick) => ({
          binCode: pick.pick_location.code,
          quantity: openPickQuantity(pick),
        }));
        const taken = item.picks.reduce(
          (sum, pick) =>
            sum.add(openPickQuantity(pick)).add(pick.consumed_quantity),
          new Decimal(0),
        );
        return {
          catalogItemId: item.catalog_item_id,
          sku: item.catalog_item?.sku ?? '',
          name: item.description,
          toFetch: item.quantity.minus(taken),
          setAside: open.filter((share) => share.quantity.gt(0)),
        };
      }),
      { candidates, defaultLocationIds },
    );
  }
}

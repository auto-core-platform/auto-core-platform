import { Injectable } from '@nestjs/common';
import {
  InvoiceStatus,
  InvoiceTaxMode,
  Prisma,
  VehicleSaleStatus,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type { VehicleMarginVatCorrectionRowDto } from './dto/vehicle-margin-vat-corrections.dto.js';
import { marginVatGross, taxPurchasePriceOfSale } from './vehicle-cost.js';
import { vehicleSaleVatRate } from './vehicle-sale-vat.js';

/** Invoiced before `vehicle-margin-v2`: these sales have no frozen purchase price. */
function affectedSalesQuery(tenantId: string, siteIds: string[]) {
  return {
    where: {
      tenant_id: tenantId,
      site_id: { in: siteIds },
      status: {
        in: [VehicleSaleStatus.INVOICED, VehicleSaleStatus.REVERSED],
      },
      purchase_price_snapshot: null,
      margin_vat_snapshot: { not: null },
      invoice: {
        is: {
          tenant_id: tenantId,
          tax_mode: InvoiceTaxMode.MARGIN_SCHEME,
          status: { notIn: [InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED] },
        },
      },
    },
    select: {
      id: true,
      vehicle_id: true,
      sale_price: true,
      margin_vat_snapshot: true,
      invoice: {
        select: {
          id: true,
          invoice_number: true,
          date: true,
          legal_entity: { select: { country_iso: true } },
        },
      },
    },
    orderBy: [{ invoice: { date: 'asc' } }, { id: 'asc' }],
  } satisfies Prisma.VehicleSaleFindManyArgs;
}

type AffectedSale = Prisma.VehicleSaleGetPayload<
  ReturnType<typeof affectedSalesQuery>
>;
type LedgerEntry = Parameters<typeof taxPurchasePriceOfSale>[0][number];

/**
 * The row for one old sale, or null when its stored VAT is already right. Without a recorded purchase
 * price the sale is listed with empty new figures: it is never calculated with 0.
 */
function correctionRow(
  sale: AffectedSale,
  entries: LedgerEntry[],
  exportedIds: ReadonlySet<string>,
): VehicleMarginVatCorrectionRowDto | null {
  const invoice = sale.invoice!;
  const taxOld = sale.margin_vat_snapshot!;
  const purchasePrice = taxPurchasePriceOfSale(entries, sale.id);
  const country = invoice.legal_entity?.country_iso;
  const taxNew =
    purchasePrice && country
      ? marginVatGross(
          sale.sale_price,
          purchasePrice,
          vehicleSaleVatRate(country),
        )
      : null;
  if (taxNew?.equals(taxOld)) return null;
  return {
    sale_id: sale.id,
    invoice_number: invoice.invoice_number,
    invoice_date: invoice.date.toISOString(),
    sale_price: sale.sale_price.toFixed(2),
    purchase_price: purchasePrice?.toFixed(2) ?? null,
    tax_old: taxOld.toFixed(2),
    tax_new: taxNew?.toFixed(2) ?? null,
    difference: taxNew?.sub(taxOld).toFixed(2) ?? null,
    exported: exportedIds.has(invoice.id),
  };
}

/** Invoice ids that are part of an accounting export run. */
function exportedDocumentIds(
  runs: { document_manifest: Prisma.JsonValue }[],
): Set<string> {
  const ids = new Set<string>();
  for (const run of runs) {
    if (!Array.isArray(run.document_manifest)) continue;
    for (const document of run.document_manifest) {
      const id = (document as { id?: unknown } | null)?.id;
      if (typeof id === 'string') ids.add(id);
    }
  }
  return ids;
}

/**
 * AUT-3568: invoiced margin sales whose stored VAT differs from the corrected rule. Read only; ACP never
 * changes old documents, the operator reports the difference to the tax office.
 */
@Injectable()
export class VehicleMarginVatCorrectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async list(): Promise<{ data: VehicleMarginVatCorrectionRowDto[] }> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const sales = await this.prisma.vehicleSale.findMany(
      affectedSalesQuery(tenantId, siteIds),
    );
    if (sales.length === 0) return { data: [] };
    const [entries, runs] = await Promise.all([
      this.prisma.vehicleLedgerEntry.findMany({
        where: {
          tenant_id: tenantId,
          vehicle_id: { in: sales.map((sale) => sale.vehicle_id) },
        },
      }),
      this.prisma.accountingExport.findMany({
        where: { tenant_id: tenantId, withdrawn_at: null },
        select: { document_manifest: true },
      }),
    ]);
    const entriesByVehicle = new Map<string, LedgerEntry[]>();
    for (const entry of entries) {
      const rows = entriesByVehicle.get(entry.vehicle_id) ?? [];
      rows.push(entry);
      entriesByVehicle.set(entry.vehicle_id, rows);
    }
    const exportedIds = exportedDocumentIds(runs);
    const data = sales.flatMap((sale) => {
      const row = correctionRow(
        sale,
        entriesByVehicle.get(sale.vehicle_id) ?? [],
        exportedIds,
      );
      return row ? [row] : [];
    });
    return { data };
  }
}

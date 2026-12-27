import { Injectable, NotFoundException } from '@nestjs/common';
import {
  Prisma,
  VehicleSaleLineTaxRule,
  VehicleSaleLineType,
  VehicleSaleNovaSource,
} from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { viennaToday } from '../../finance/receivables/receivables-bucket.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { NovaCalculationService } from '../../vehicle/nova-calculation.service.js';
import { assertNovaSite } from '../nova-status/vehicle-nova-status.helpers.js';
import { loadSiteVatRate } from '../vehicle-sale-vat.js';
import type {
  SaveVehicleSaleNovaDto,
  VehicleSaleNovaProposalDto,
} from '../dto/vehicle-sale-nova.dto.js';
import type { LockedDraft } from './vehicle-sale-draft-lock.js';
import {
  findNovaLine,
  isoDay,
  novaBaseGross,
  novaBasis,
  novaCo2,
  novaExplanation,
  readNovaInput,
  type NovaStoredInput,
} from './vehicle-sale-line.nova.js';
import { VehicleSaleLineService } from './vehicle-sale-line.service.js';
import {
  assertPaidNovaAcknowledged,
  findPaidNova,
  novaIncomplete,
  novaStandardOnly,
} from './vehicle-sale-nova.rules.js';

/** What the user's choice stores, before it is compared with the draft it belongs to. */
type NovaAmount = {
  amount: Prisma.Decimal;
  tariffVersion: string | null;
  warnings: string[];
  input: Omit<NovaStoredInput, 'basis'>;
};

/**
 * AUT-4555: the NoVA line of a draft sale. The amount is only written on the user's action: a new calculator
 * result, a typed amount, or the confirmation of the old one.
 */
@Injectable()
export class VehicleSaleNovaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly calculator: NovaCalculationService,
    private readonly lines: VehicleSaleLineService,
  ) {}

  async proposal(saleId: string): Promise<VehicleSaleNovaProposalDto> {
    const sale = await this.findSale(saleId);
    const rate = await loadSiteVatRate(
      this.prisma,
      sale.tenant_id,
      sale.site_id!,
    );
    // A sale without stored lines is one vehicle line with `sale_price`.
    const gross = sale.lines.length
      ? novaBaseGross(sale.lines)
      : sale.sale_price;
    return {
      net_price: gross
        .div(rate.div(100).add(1))
        .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
        .toFixed(2),
      tax_date: sale.handed_over_at
        ? isoDay(sale.handed_over_at)
        : viennaToday(),
      co2_g_km: novaCo2(sale.vehicle),
      contract_date: sale.contract_concluded_at
        ? isoDay(sale.contract_concluded_at)
        : null,
      paid: await findPaidNova(this.prisma, {
        tenantId: sale.tenant_id,
        vehicleId: sale.vehicle_id,
      }),
    };
  }

  async save(saleId: string, dto: SaveVehicleSaleNovaDto) {
    const sale = await this.findSale(saleId);
    const next =
      dto.source === VehicleSaleNovaSource.CALCULATOR
        ? await this.calculated(sale.vehicle_id, dto)
        : typed(dto);
    return this.lines.change(saleId, async (draft) => {
      await assertNovaDraft(draft);
      await assertPaidNovaAcknowledged(
        draft.tx,
        { tenantId: draft.tenantId, vehicleId: draft.vehicle.id },
        dto.paid_reason,
      );
      await writeNovaLine(draft, dto.source, {
        ...next,
        input: {
          ...next.input,
          ...(dto.paid_reason?.trim()
            ? { paid_reason: dto.paid_reason.trim() }
            : {}),
        },
      });
    });
  }

  /** "The old amount stays": it is now checked against what the sale holds today. */
  confirm(saleId: string) {
    return this.lines.change(saleId, async (draft) => {
      await assertNovaDraft(draft);
      const line = findNovaLine(draft.lines);
      if (!line)
        throw new NotFoundException({
          code: 'VEHICLE_SALE_NOVA_LINE_NOT_FOUND',
          message: 'NoVA position not found.',
        });
      await draft.tx.vehicleSaleLine.updateMany({
        where: { id: line.id, tenant_id: draft.tenantId },
        data: {
          nova_input: {
            ...readNovaInput(line),
            basis: currentBasis(draft),
          },
        },
      });
    });
  }

  private async findSale(saleId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const sale = await this.prisma.vehicleSale.findFirst({
      where: {
        id: saleId,
        tenant_id: tenantId,
        site_id: { in: siteIds },
        vehicle: { is: { tenant_id: tenantId, site_id: { in: siteIds } } },
      },
      include: { vehicle: true, lines: true },
    });
    if (!sale?.site_id) {
      throw new NotFoundException({
        code: 'VEHICLE_SALE_NOT_FOUND',
        message: `Vehicle sale ${saleId} not found`,
      });
    }
    await assertNovaSite(this.prisma, tenantId, sale.site_id);
    return sale;
  }

  private async calculated(
    vehicleId: string,
    dto: SaveVehicleSaleNovaDto,
  ): Promise<NovaAmount> {
    if (dto.net_price === undefined || !dto.tax_date) throw novaIncomplete();
    const result = await this.calculator.calculate({
      vehicleId,
      netPriceEuro: dto.net_price,
      taxableEventDate: dto.tax_date,
      contractDate: dto.contract_date,
    });
    return {
      amount: new Prisma.Decimal(result.novaAmountEuro),
      tariffVersion: result.tariffVersionId,
      warnings: result.warnings,
      input: {
        net_base: dto.net_price.toFixed(2),
        tax_date: dto.tax_date,
        contract_date: dto.contract_date ?? null,
        explanation: novaExplanation(result),
      },
    };
  }
}

function typed(dto: SaveVehicleSaleNovaDto): NovaAmount {
  const sourceText = dto.source_text?.trim();
  if (dto.amount === undefined || !sourceText) throw novaIncomplete();
  return {
    amount: new Prisma.Decimal(dto.amount),
    tariffVersion: null,
    warnings: [],
    input: { source_text: sourceText },
  };
}

async function assertNovaDraft(draft: LockedDraft): Promise<void> {
  if (!draft.standard) throw novaStandardOnly();
  await assertNovaSite(draft.tx, draft.tenantId, draft.siteId);
}

const currentBasis = (draft: LockedDraft) =>
  novaBasis({
    lines: draft.lines,
    vehicle: draft.vehicle,
    handed_over_at: draft.handedOverAt,
  });

/** One NoVA line per sale: a new result replaces the old one. */
async function writeNovaLine(
  draft: LockedDraft,
  source: VehicleSaleNovaSource,
  next: NovaAmount,
): Promise<void> {
  const { tx, tenantId, siteId, saleId } = draft;
  const data = {
    description: 'NoVA',
    quantity: new Prisma.Decimal(1),
    unit_price_gross: next.amount,
    total_gross: next.amount,
    tax_rule: VehicleSaleLineTaxRule.NOVA,
    tax_rate: new Prisma.Decimal(0),
    nova_source: source,
    nova_tariff_version: next.tariffVersion,
    nova_warnings: next.warnings,
    nova_input: {
      ...next.input,
      basis: currentBasis(draft),
    } as unknown as Prisma.InputJsonValue,
  };
  const existing = findNovaLine(draft.lines);
  if (existing) {
    await tx.vehicleSaleLine.updateMany({
      where: { id: existing.id, tenant_id: tenantId },
      data,
    });
    return;
  }
  await tx.vehicleSaleLine.create({
    data: {
      ...data,
      tenant_id: tenantId,
      site_id: siteId,
      vehicle_sale_id: saleId,
      line_type: VehicleSaleLineType.NOVA,
      position: Math.max(...draft.lines.map((line) => line.position)) + 1,
    },
  });
}

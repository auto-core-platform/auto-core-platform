import { UnprocessableEntityException } from '@nestjs/common';
import type { LegalEntity } from '@prisma/client';
import { STATUTORY_SMALL_AMOUNT_LIMITS } from '../invoices/small-amount-invoice.js';
import type { UpdateLegalEntityDto } from './dto/site.dto.js';
import type { buildLegalEntitySellerUpdateData } from './legal-entity-seller.validation.js';

type SellerUpdate = ReturnType<typeof buildLegalEntitySellerUpdateData>;

const SELLER_PROFILE_KEYS = [
  'address_street',
  'address_line2',
  'address_zip',
  'address_city',
  'tax_number',
  'vat_id',
  'iban',
  'bic',
  'bank_name',
  'email',
  'phone',
  'registration_number',
  'registration_court',
  'representatives',
  'payment_terms_days',
  'payment_terms_text',
] as const satisfies readonly (keyof SellerUpdate)[];

export function buildLegalEntityProfileUpdateData(
  existing: LegalEntity,
  dto: UpdateLegalEntityDto,
  sellerUpdate: SellerUpdate,
) {
  const data: Record<string, unknown> = {
    name: sellerUpdate.name ?? existing.name,
    is_active: dto.isActive ?? existing.is_active,
  };

  for (const key of SELLER_PROFILE_KEYS) {
    const value = sellerUpdate[key];
    if (value !== undefined) {
      data[key] = value;
    }
  }

  applyShopSuppliesUpdate(data, dto);

  if (dto.freightInInventoryCost !== undefined) {
    data.freight_in_inventory_cost = dto.freightInInventoryCost;
  }

  if (dto.printServiceAdvisor !== undefined) {
    data.print_service_advisor = dto.printServiceAdvisor;
  }

  if (dto.repairOrderRequirement !== undefined) {
    data.repair_order_requirement = dto.repairOrderRequirement;
  }

  if (dto.loanerDriverRetentionMonths !== undefined) {
    data.loaner_driver_retention_months = dto.loanerDriverRetentionMonths;
  }

  applySmallAmountLimit(data, existing, dto);

  if (dto.rksvMode !== undefined) {
    data.rksv_mode = dto.rksvMode;
  }

  applyCoreValueTaxation(data, existing, dto);

  if (dto.vatTaxation !== undefined) {
    data.vat_taxation = dto.vatTaxation;
  }

  return data;
}

/** AUT-644: the AT "Wert Altteil" line; a German entity can never switch it on. */
function applyCoreValueTaxation(
  data: Record<string, unknown>,
  existing: { country_iso: string },
  dto: UpdateLegalEntityDto,
): void {
  if (dto.atCoreValueTaxation === undefined) return;
  if (dto.atCoreValueTaxation && existing.country_iso !== 'AT') {
    throw new UnprocessableEntityException({
      code: 'CORE_VALUE_AT_NOT_ENABLED',
      message: 'Core value taxation is an Austrian setting.',
    });
  }
  data.at_core_value_taxation = dto.atCoreValueTaxation;
}

function applyShopSuppliesUpdate(
  data: Record<string, unknown>,
  dto: UpdateLegalEntityDto,
): void {
  if (dto.shopSuppliesEnabled !== undefined) {
    data.shop_supplies_enabled = dto.shopSuppliesEnabled;
  }
  if (dto.shopSuppliesPercent !== undefined) {
    data.shop_supplies_percent = dto.shopSuppliesPercent;
  }
  if (dto.shopSuppliesBase !== undefined) {
    data.shop_supplies_base = dto.shopSuppliesBase;
  }
  if (dto.shopSuppliesCapNet !== undefined) {
    data.shop_supplies_cap_net = dto.shopSuppliesCapNet;
  }
  if (dto.shopSuppliesRevenueGroup !== undefined) {
    data.shop_supplies_revenue_group =
      dto.shopSuppliesRevenueGroup?.trim() || null;
  }
}

/** AUT-3368: the business may lower the statutory small-amount limit, never raise it. */
function applySmallAmountLimit(
  data: Record<string, unknown>,
  existing: LegalEntity,
  dto: UpdateLegalEntityDto,
): void {
  const limit = dto.smallAmountInvoiceLimit;
  if (limit === undefined) return;
  const statutory = STATUTORY_SMALL_AMOUNT_LIMITS[existing.country_iso];
  if (limit !== null && limit > Number(statutory)) {
    throw new UnprocessableEntityException({
      code: 'SMALL_AMOUNT_LIMIT_TOO_HIGH',
      message: `The limit can be at most ${statutory}.`,
      params: { limit: statutory, currency: 'EUR' },
    });
  }
  data.small_amount_invoice_limit = limit;
}

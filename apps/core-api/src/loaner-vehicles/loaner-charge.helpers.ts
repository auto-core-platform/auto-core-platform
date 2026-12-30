import {
  CostBearer,
  LoanerChargeKind,
  LoanerChargeTaxType,
  Prisma,
  WorkshopLineItemType,
} from '@prisma/client';
import { loadLineTaxContext } from '../invoices/line-tax-rate.js';
import { convertGrossUnitPriceToNet } from '../invoices/invoice-snapshot-v2.js';
import { findOrCreateStorageFeeTask } from '../tyre-storage/tyre-storage-fee.helpers.js';
import {
  LOANER_FEE_DESCRIPTION,
  LOANER_FEE_ITEM_NO,
} from '../workshop/workshop-loaner-fee.helpers.js';
import { isWorkshopOrderBilled } from './loaner-fee.helpers.js';
import {
  computeLoanerFuelCharge,
  loanerChargeDescription,
  LOANER_NON_TAXABLE_REASON,
  resolveLoanerChargeTaxTypes,
} from './loaner-charge.rules.js';
import {
  loanerChargeAmountRequiredException,
  loanerChargeAttachmentRequiredException,
  loanerFuelSetupMissingException,
  loanerNonTaxableAccountMissingException,
} from './loaner.errors.js';

export type LoanerChargeInput = {
  kind: LoanerChargeKind;
  amountCents?: number;
  attachmentDataUrl?: string;
  attachmentName?: string;
};

export type PreparedLoanerCharge = {
  kind: LoanerChargeKind;
  description: string;
  amount_cents: number;
  tax_type: LoanerChargeTaxType;
  tax_rate: Prisma.Decimal;
  revenue_group_name: string | null;
  attachment_data_url: string | null;
  attachment_name: string | null;
};

export async function loadLoanerChargeSettings(
  db: Prisma.TransactionClient,
  tenantId: string,
) {
  const row = await db.loanerChargeSettings.findFirst({
    where: { tenant_id: tenantId },
  });
  // The own account must still be an active 0 % group.
  const group = row?.non_taxable_revenue_group_id
    ? await db.revenueGroup.findFirst({
        where: {
          tenant_id: tenantId,
          id: row.non_taxable_revenue_group_id,
          is_active: true,
          tax_rate: 0,
        },
        select: { id: true, name: true },
      })
    : null;
  return {
    fuelPriceCentsPerLiter: row?.fuel_price_cents_per_liter ?? null,
    fuelFlatFeeCents: row?.fuel_flat_fee_cents ?? null,
    nonTaxableGroup: group,
    taxTypes: resolveLoanerChargeTaxTypes(row?.tax_types),
  };
}

type Settings = Awaited<ReturnType<typeof loadLoanerChargeSettings>>;

type FuelBasis = {
  tankLiters: number | null;
  fuelOut: number | null;
  fuelIn: number;
};

/** Amount and text of one charge; fuel is calculated unless an amount was entered. */
function priceCharge(
  input: LoanerChargeInput,
  taxType: LoanerChargeTaxType,
  settings: Settings,
  fuel: FuelBasis,
): { amountCents: number; description: string } {
  const description = loanerChargeDescription(input.kind, taxType);
  if (input.amountCents !== undefined && input.amountCents > 0) {
    return { amountCents: input.amountCents, description };
  }
  if (input.kind !== 'FUEL') throw loanerChargeAmountRequiredException();
  if (!fuel.tankLiters || !settings.fuelPriceCentsPerLiter) {
    throw loanerFuelSetupMissingException();
  }
  const calculated = computeLoanerFuelCharge({
    ...fuel,
    priceCentsPerLiter: settings.fuelPriceCentsPerLiter,
    flatFeeCents: settings.fuelFlatFeeCents,
  });
  if (!calculated) throw loanerChargeAmountRequiredException();
  return calculated;
}

/** Validates the entered charges and fixes their text, amount, tax and account. */
export async function prepareLoanerCharges(
  db: Prisma.TransactionClient,
  params: {
    tenantId: string;
    siteId: string;
    inputs: readonly LoanerChargeInput[] | undefined;
    fuel: FuelBasis;
  },
): Promise<PreparedLoanerCharge[]> {
  const { tenantId, siteId, inputs } = params;
  if (!inputs?.length) return [];
  const settings = await loadLoanerChargeSettings(db, tenantId);
  const { countryRate } = await loadLineTaxContext(db, tenantId, siteId);
  const context = { settings, countryRate, fuel: params.fuel };
  return inputs.map((input) => prepareCharge(input, context));
}

/** Tax rate and account of the charge's tax case; "nicht steuerbar" needs its own account. */
function resolveChargeTax(
  taxType: LoanerChargeTaxType,
  settings: Settings,
  countryRate: Prisma.Decimal,
) {
  if (taxType !== 'NON_TAXABLE') {
    return { tax_rate: countryRate, revenue_group_name: null };
  }
  if (!settings.nonTaxableGroup) {
    throw loanerNonTaxableAccountMissingException();
  }
  return {
    tax_rate: new Prisma.Decimal(0),
    revenue_group_name: settings.nonTaxableGroup.name,
  };
}

function prepareCharge(
  input: LoanerChargeInput,
  context: { settings: Settings; countryRate: Prisma.Decimal; fuel: FuelBasis },
): PreparedLoanerCharge {
  const taxType = context.settings.taxTypes[input.kind];
  const tax = resolveChargeTax(taxType, context.settings, context.countryRate);
  if (input.kind === 'FINE' && !input.attachmentDataUrl) {
    throw loanerChargeAttachmentRequiredException();
  }
  const price = priceCharge(input, taxType, context.settings, context.fuel);
  return {
    kind: input.kind,
    description: price.description,
    amount_cents: price.amountCents,
    tax_type: taxType,
    ...tax,
    attachment_data_url: input.attachmentDataUrl ?? null,
    attachment_name: input.attachmentName ?? null,
  };
}

/** The workshop order that can still bill the customer, else null. */
async function findBillableOrder(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  orderId: string | null,
): Promise<string | null> {
  if (!orderId) return null;
  const order = await tx.workshopOrder.findFirst({
    where: { tenant_id: tenantId, id: orderId, site_id: siteId },
    select: { status: true },
  });
  if (!order || order.status === 'CANCELLED') return null;
  const billed = await isWorkshopOrderBilled(tx, {
    tenantId,
    orderId,
    status: order.status,
    costBearer: CostBearer.CUSTOMER,
  });
  return billed ? null : orderId;
}

/** Stores each charge; on a billable order it also becomes its own line, else it stays open. */
export async function createLoanerCharges(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    siteId: string;
    bookingId: string;
    orderId: string | null;
    charges: readonly PreparedLoanerCharge[];
  },
): Promise<{ onOrder: number; open: number }> {
  const { tenantId, siteId, bookingId, charges } = params;
  if (charges.length === 0) return { onOrder: 0, open: 0 };
  const orderId = await findBillableOrder(tx, tenantId, siteId, params.orderId);
  let taskId: string | undefined;
  if (orderId) {
    ({ id: taskId } = await findOrCreateStorageFeeTask(
      tx,
      tenantId,
      orderId,
      LOANER_FEE_DESCRIPTION,
    ));
    // An editor still holding the old version must get the conflict, not drop the new lines.
    await tx.workshopTask.updateMany({
      where: { id: taskId, tenant_id: tenantId },
      data: { line_items_version: { increment: 1 } },
    });
  }
  for (const charge of charges) {
    let lineItemId: string | null = null;
    if (taskId) {
      const gross = new Prisma.Decimal(charge.amount_cents).div(100);
      const line = await tx.workshopTaskLineItem.create({
        data: {
          tenant_id: tenantId,
          workshop_task_id: taskId,
          cost_bearer: CostBearer.CUSTOMER,
          type: WorkshopLineItemType.FEE,
          part_execution_status: null,
          item_no: LOANER_FEE_ITEM_NO,
          description: charge.description,
          quantity: new Prisma.Decimal(1),
          unit_price: convertGrossUnitPriceToNet(gross, charge.tax_rate),
          gross_unit_price: gross,
          tax_rate: charge.tax_rate,
          ...(charge.tax_type === 'NON_TAXABLE' && {
            tax_reason: LOANER_NON_TAXABLE_REASON,
            revenue_group_name: charge.revenue_group_name,
          }),
          labor_operation_id: null,
        },
      });
      lineItemId = line.id;
    }
    await tx.loanerCharge.create({
      data: {
        ...charge,
        tenant_id: tenantId,
        booking_id: bookingId,
        fee_line_item_id: lineItemId,
      },
    });
  }
  return taskId
    ? { onOrder: charges.length, open: 0 }
    : { onOrder: 0, open: charges.length };
}

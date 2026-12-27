import {
  BadRequestException,
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
  type CustomerBlockLevel,
  VehicleAcquisitionKind,
  type VehicleInventoryRole,
  VehiclePurchaseSellerType,
  VehiclePurchaseStatus,
  VehicleSaleStatus,
  VehicleStockStatus,
  type VehiclePurchase,
} from '@prisma/client';
import { isCustomerBlockedForAction } from '../customer/customer-block.helpers.js';
import type { PatchVehicleSaleDto } from './dto/patch-vehicle-sale.dto.js';
import { DEALER_INVENTORY_ROLES } from '../site/site.constants.js';
import {
  assertTradeInIsNotSoldVehicle,
  assertValidTradeInAllowance,
} from './vehicle-trade-in.js';
import { privatePartyId } from './financing/vehicle-sale-financing.rules.js';

export const SELLABLE_STATUSES: VehicleStockStatus[] = [
  VehicleStockStatus.IN_STOCK,
  VehicleStockStatus.RESERVED,
];
export const SALE_STATE_CHANGED_MESSAGE =
  'Vehicle sale state or site changed concurrently. Please refresh.';
export const TRADE_IN_NO_LONGER_VALID_MESSAGE =
  'The trade-in vehicle is no longer valid for this sale. Please refresh.';

type VehicleSellability = {
  inventory_role: VehicleInventoryRole | null;
  stock_status: VehicleStockStatus | null;
  reserved_for_customer_id: string | null;
  reserved_for_customer?: {
    first_name: string;
    last_name: string;
    company_name: string | null;
  } | null;
};

export const VEHICLE_SALE_NOT_MARGIN_SCHEME_STOCK =
  'VEHICLE_SALE_NOT_MARGIN_SCHEME_STOCK';

export const VEHICLE_SALE_RESERVED_FOR_OTHER_CUSTOMER =
  'VEHICLE_SALE_RESERVED_FOR_OTHER_CUSTOMER';

export const VEHICLE_SALE_CUSTOMER_BLOCKED = 'VEHICLE_SALE_CUSTOMER_BLOCKED';

/** Used, new and demo cars of the dealer's stock (AUT-3579: new and demo cars sell with standard VAT). */
export function isDealerStockRole(role: VehicleInventoryRole | null): boolean {
  return (DEALER_INVENTORY_ROLES as readonly (string | null)[]).includes(role);
}

/** AUT-3573: a buyer blocked for invoicing (INVOICING or ALL) gets no vehicle invoice. */
export function assertBuyerNotBlockedForInvoicing(buyer: {
  block_level: CustomerBlockLevel | null;
}): void {
  if (isCustomerBlockedForAction(buyer.block_level, 'INVOICING')) {
    throw new BadRequestException({
      code: VEHICLE_SALE_CUSTOMER_BLOCKED,
      message: 'Customer is blocked for invoicing.',
    });
  }
}

const reservedForName = (vehicle: VehicleSellability): string => {
  const customer = vehicle.reserved_for_customer;
  if (!customer) {
    return '';
  }
  return (
    customer.company_name?.trim() ||
    `${customer.first_name} ${customer.last_name}`.trim()
  );
};

/** A car in preparation can still be reserved for a buyer, so its reservation counts too. */
const HOLDS_A_RESERVATION: (VehicleStockStatus | null)[] = [
  VehicleStockStatus.RESERVED,
  VehicleStockStatus.IN_PREP,
];

const isReservedForAnotherBuyer = (
  vehicle: VehicleSellability,
  buyerId: string,
  driverId?: string | null,
): boolean => {
  if (!HOLDS_A_RESERVATION.includes(vehicle.stock_status)) {
    return false;
  }
  return (
    Boolean(vehicle.reserved_for_customer_id) &&
    vehicle.reserved_for_customer_id !== buyerId &&
    vehicle.reserved_for_customer_id !== driverId
  );
};

/** Vehicle-side sellability: dealer stock, a sellable status, and not reserved for another buyer. */
export function assertVehicleIsSellable(
  vehicle: VehicleSellability,
  buyerId: string,
  options: { allowPreparation?: boolean; driverId?: string | null } = {},
): void {
  if (!isDealerStockRole(vehicle.inventory_role)) {
    throw new ConflictException({
      code: VEHICLE_SALE_NOT_MARGIN_SCHEME_STOCK,
      message: 'Vehicle is not dealer stock',
    });
  }
  if (
    !vehicle.stock_status ||
    !(
      SELLABLE_STATUSES.includes(vehicle.stock_status) ||
      (options.allowPreparation &&
        vehicle.stock_status === VehicleStockStatus.IN_PREP)
    )
  ) {
    throw new ConflictException({
      code: 'VEHICLE_SALE_VEHICLE_NOT_SELLABLE',
      message: 'Vehicle is not available for sale',
    });
  }
  if (isReservedForAnotherBuyer(vehicle, buyerId, options.driverId)) {
    throw new ConflictException({
      code: VEHICLE_SALE_RESERVED_FOR_OTHER_CUSTOMER,
      message: 'Vehicle is reserved for a different customer',
      customerName: reservedForName(vehicle),
    });
  }
}

export type TradeInLinkSale = {
  trade_in_purchase_id: string | null;
  customer_id: string;
  financing?: { driver_customer_id: string | null } | null;
  sale_price: Prisma.Decimal;
  vehicle: { vin: string | null };
};

const isLiveCustomerTradeIn = (purchase: VehiclePurchase): boolean =>
  purchase.status !== VehiclePurchaseStatus.CANCELLED &&
  purchase.acquisition_kind === VehicleAcquisitionKind.TRADE_IN;

const isTradeInAtSale = (
  sale: TradeInLinkSale,
  purchase: VehiclePurchase,
  siteId: string,
): boolean =>
  purchase.seller_type === VehiclePurchaseSellerType.CUSTOMER &&
  purchase.customer_id === privatePartyId(sale) &&
  purchase.site_id === siteId;

/**
 * Re-validates the attached trade-in at finalize: the sale may have changed since it was set.
 * Returns the trade-in purchase whose purchase_price is the allowance, or null without a trade-in.
 */
export function assertFinalizableTradeIn(
  sale: TradeInLinkSale,
  purchase: VehiclePurchase | null,
  siteId: string,
): VehiclePurchase | null {
  if (!sale.trade_in_purchase_id) {
    return null;
  }
  // A link that cannot be read at this site must not finalize as a sale without its trade-in.
  if (
    !purchase?.vin ||
    !isLiveCustomerTradeIn(purchase) ||
    !isTradeInAtSale(sale, purchase, siteId)
  ) {
    throw new ConflictException({
      code: 'VEHICLE_SALE_TRADE_IN_INVALID',
      message: TRADE_IN_NO_LONGER_VALID_MESSAGE,
    });
  }
  assertValidTradeInAllowance(purchase.purchase_price, sale.sale_price);
  assertTradeInIsNotSoldVehicle(purchase.vin, sale.vehicle.vin);
  return purchase;
}

/** A trade-in attached to a draft blocks a buyer change and a sale price below its allowance. */
export function assertDraftTradeInCompatible(
  sale: { customer_id: string },
  dto: PatchVehicleSaleDto,
  tradeIn: VehiclePurchase | null,
): void {
  if (!tradeIn) {
    return;
  }
  if (dto.customer_id && dto.customer_id !== sale.customer_id) {
    throw new UnprocessableEntityException({
      code: 'VEHICLE_SALE_BUYER_CHANGE_HAS_TRADE_IN',
      message: 'Remove the trade-in before changing the buyer of this sale',
    });
  }
  if (dto.sale_price !== undefined) {
    assertValidTradeInAllowance(
      tradeIn.purchase_price,
      new Prisma.Decimal(dto.sale_price),
    );
  }
}

/** A caller-supplied expected site must still match the sale's site when one is recorded. */
export function assertExpectedSaleSite(
  sale: { site_id: string | null },
  dto: Pick<PatchVehicleSaleDto, 'expectedSiteId'>,
): void {
  if (dto.expectedSiteId === undefined || !sale.site_id) {
    return;
  }
  if (dto.expectedSiteId !== sale.site_id) {
    throw new ConflictException({
      code: 'VEHICLE_SALE_STATE_CHANGED',
      message: 'Vehicle sale site changed concurrently. Please refresh.',
    });
  }
}

/** Scopes the draft update to a DRAFT still on the expected site, so a stale write matches nothing. */
export function buildDraftUpdateWhere(
  scope: { id: string; tenantId: string },
  sale: { site_id: string | null },
  dto: Pick<PatchVehicleSaleDto, 'expectedSiteId'>,
  isRetargeting: boolean,
): Prisma.VehicleSaleWhereInput {
  return {
    id: scope.id,
    tenant_id: scope.tenantId,
    status: VehicleSaleStatus.DRAFT,
    ...(isRetargeting && sale.site_id ? { site_id: sale.site_id } : {}),
    ...(dto.expectedSiteId ? { site_id: dto.expectedSiteId } : {}),
  };
}

/** AUT-3330: the tax case and its VIES check belong to one buyer; another buyer starts domestic. */
export function taxCaseResetOnBuyerChange(
  sale: { customer_id: string },
  dto: Pick<PatchVehicleSaleDto, 'customer_id'>,
): Prisma.VehicleSaleUncheckedUpdateManyInput {
  return dto.customer_id && dto.customer_id !== sale.customer_id
    ? { tax_case: 'DOMESTIC', tax_case_evidence: Prisma.DbNull }
    : {};
}

export function buildDraftUpdateData(
  dto: PatchVehicleSaleDto,
  warrantyFields: Prisma.VehicleSaleUncheckedUpdateManyInput,
  targetSiteId: string | undefined,
  isRetargeting: boolean,
): Prisma.VehicleSaleUncheckedUpdateManyInput {
  const data: Prisma.VehicleSaleUncheckedUpdateManyInput = {
    customer_id: dto.customer_id,
    sale_price:
      dto.sale_price !== undefined
        ? new Prisma.Decimal(dto.sale_price)
        : undefined,
    seller_employee_id: dto.seller_employee_id,
    ...warrantyFields,
  };
  if (isRetargeting) {
    data.site_id = targetSiteId;
  }
  return data;
}

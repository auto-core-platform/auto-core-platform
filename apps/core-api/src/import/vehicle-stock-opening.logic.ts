import {
  CustomerType,
  ImportRowAction,
  Prisma,
  VehicleInventoryRole,
  VehiclePurchaseSellerType,
  VehiclePurchaseTaxBasis,
} from '@prisma/client';
import { normalizeLocationCode } from '../inventory/location-mutation.helpers.js';
import {
  assertPurchaseTaxAnswer,
  deductibleInputVat,
  isNewOrDemo,
} from '../vehicle-stock/vehicle-tax.js';
import { errorRow, invalidIssue } from './canonical-csv-cell.util.js';
import {
  decidedByExternalId,
  OpeningRowReader,
} from './vehicle-stock-opening.cells.js';
import type { DryRunRowResult, ImportRowIssue } from './import.types.js';

export const OPENING_ROLES = [
  VehicleInventoryRole.USED,
  VehicleInventoryRole.NEW,
  VehicleInventoryRole.DEMO,
] as const;

const TAX_BASES = Object.values(VehiclePurchaseTaxBasis);

/** Own rental and courtesy cars are fleet, not trading stock. */
const FLEET_ROLES = new Set(['RENTAL', 'LOANER', 'COURTESY', 'OWN_RENTAL']);

export type OpeningVehicle = {
  id: string;
  make: string;
  model: string;
  year: number;
  vin: string | null;
  inStock: boolean;
  soldBefore: boolean;
  fleet: boolean;
};

export type OpeningSite = {
  id: string;
  countryIso: string;
  vatRate: Prisma.Decimal;
  defaultLotId: string | null;
  lotIdByCode: Map<string, string>;
};

export type OpeningSeller = { id: string; customerType: CustomerType | null };

export type OpeningPlanContext = {
  cutoverDate: string;
  vehicleByExternalId: Map<string, OpeningVehicle>;
  siteByCode: Map<string, OpeningSite>;
  vendorByExternalId: Map<string, OpeningSeller>;
  customerByExternalId: Map<string, OpeningSeller>;
  /** External ids whose imported purchase still stands; a second run leaves them alone. */
  importedExternalIds: Set<string>;
  /** External ids still mapped to a cancelled purchase; a new import replaces it. */
  cancelledByExternalId: Map<string, string>;
  externalIdSeenInFile: Map<string, number>;
  vehicleSeenInFile: Map<string, number>;
};

/** What the apply stage writes for one car; amounts are decimal strings. */
export type OpeningPayload = {
  external_id: string;
  vehicle_id: string;
  site_id: string;
  location_id: string;
  inventory_role: VehicleInventoryRole;
  tax_basis: VehiclePurchaseTaxBasis;
  received_on: string;
  purchase_price: string;
  net_value: string;
  seller_type: VehiclePurchaseSellerType;
  vendor_id: string | null;
  customer_id: string | null;
  seller_invoice_number: string | null;
  replaces_entity_id?: string;
};

type Draft = {
  reader: OpeningRowReader;
  warnings: ImportRowIssue[];
};

function issue(code: string, field: string, message: string): ImportRowIssue {
  return { code, field, message };
}

function readRole(reader: OpeningRowReader): VehicleInventoryRole | null {
  if (FLEET_ROLES.has(reader.text('inventory_role').toUpperCase())) {
    reader.errors.push(
      issue(
        'IMPORT_VEHICLE_STOCK_FLEET_CAR',
        'inventory_role',
        'own rental and courtesy cars are fleet, not trading stock',
      ),
    );
    return null;
  }
  return reader.choice('inventory_role', OPENING_ROLES);
}

/** Why this vehicle cannot become trading stock, or null. */
function blockedReason(vehicle: OpeningVehicle): string | null {
  if (vehicle.inStock) return 'IMPORT_VEHICLE_STOCK_ALREADY_IN_STOCK';
  if (vehicle.soldBefore) return 'IMPORT_VEHICLE_STOCK_SOLD_BEFORE';
  return vehicle.fleet ? 'IMPORT_VEHICLE_STOCK_FLEET_CAR' : null;
}

function resolveVehicle(
  draft: Draft,
  ctx: OpeningPlanContext,
  rowNo: number,
): OpeningVehicle | null {
  const externalId = draft.reader.required('vehicle_external_id');
  if (!externalId) return null;
  const vehicle = ctx.vehicleByExternalId.get(externalId);
  if (!vehicle) {
    draft.reader.errors.push(
      issue(
        'IMPORT_VEHICLE_STOCK_UNKNOWN_VEHICLE',
        'vehicle_external_id',
        'the vehicle is not imported',
      ),
    );
    return null;
  }
  const first = ctx.vehicleSeenInFile.get(vehicle.id);
  if (first !== undefined) {
    draft.reader.errors.push(
      issue(
        'IMPORT_VEHICLE_STOCK_DUPLICATE_VEHICLE',
        'vehicle_external_id',
        `the vehicle is already on row ${first}`,
      ),
    );
    return null;
  }
  ctx.vehicleSeenInFile.set(vehicle.id, rowNo);
  const blocked = blockedReason(vehicle);
  if (blocked) {
    draft.reader.errors.push(
      issue(blocked, 'vehicle_external_id', 'the vehicle cannot be imported'),
    );
    return null;
  }
  return vehicle;
}

function resolveSite(
  draft: Draft,
  ctx: OpeningPlanContext,
): { site: OpeningSite; lotId: string } | null {
  const code = draft.reader.required('site_code');
  if (!code) return null;
  const site = ctx.siteByCode.get(code);
  if (!site) {
    draft.reader.errors.push(
      issue('IMPORT_UNKNOWN_SITE', 'site_code', 'unknown site'),
    );
    return null;
  }
  const lotCode = normalizeLocationCode(draft.reader.text('location_code'));
  const lotId = lotCode ? site.lotIdByCode.get(lotCode) : site.defaultLotId;
  if (!lotId) {
    draft.reader.errors.push(
      issue(
        'IMPORT_VEHICLE_STOCK_NO_LOT',
        lotCode ? 'location_code' : 'site_code',
        'the site has no matching vehicle lot',
      ),
    );
    return null;
  }
  return { site, lotId };
}

type ResolvedSeller = {
  type: VehiclePurchaseSellerType;
  vendorId: string | null;
  customerId: string | null;
  customerType: CustomerType | null;
};

function sellerFromFile(
  draft: Draft,
  ctx: OpeningPlanContext,
  basis: VehiclePurchaseTaxBasis,
): ResolvedSeller | null {
  const vendorRef = draft.reader.text('seller_vendor_external_id');
  const customerRef = draft.reader.text('seller_customer_external_id');
  if (vendorRef && customerRef) {
    draft.reader.errors.push(
      invalidIssue(
        'seller_customer_external_id',
        'name a vendor or a customer, not both',
      ),
    );
    return null;
  }
  if (vendorRef) {
    const vendor = ctx.vendorByExternalId.get(vendorRef);
    if (vendor) {
      return {
        type: VehiclePurchaseSellerType.VENDOR,
        vendorId: vendor.id,
        customerId: null,
        customerType: null,
      };
    }
  } else if (customerRef) {
    const customer = ctx.customerByExternalId.get(customerRef);
    if (customer) {
      return {
        type: VehiclePurchaseSellerType.CUSTOMER,
        vendorId: null,
        customerId: customer.id,
        customerType: customer.customerType,
      };
    }
  } else {
    draft.warnings.push(
      issue(
        'IMPORT_VEHICLE_STOCK_SELLER_UNKNOWN',
        'seller_vendor_external_id',
        'no seller: the car is imported with "seller unknown"',
      ),
    );
    return {
      type:
        basis === VehiclePurchaseTaxBasis.PRIVATE_SELLER
          ? VehiclePurchaseSellerType.CUSTOMER
          : VehiclePurchaseSellerType.VENDOR,
      vendorId: null,
      customerId: null,
      customerType: null,
    };
  }
  draft.reader.errors.push(
    issue(
      'IMPORT_VEHICLE_STOCK_UNKNOWN_SELLER',
      vendorRef ? 'seller_vendor_external_id' : 'seller_customer_external_id',
      'the seller is not imported',
    ),
  );
  return null;
}

/** The same tax check as a normal purchase (`vehicle-tax.ts`). */
function checkTaxAnswer(
  draft: Draft,
  seller: ResolvedSeller,
  role: VehicleInventoryRole,
  basis: VehiclePurchaseTaxBasis,
  invoiceNumber: string,
): void {
  try {
    assertPurchaseTaxAnswer({
      seller_type: seller.type,
      customer_type: seller.customerType,
      inventory_role: role,
      tax_basis: basis,
      seller_invoice_number: invoiceNumber,
    });
  } catch (error) {
    const response = (
      error as { getResponse?: () => { code?: string; message?: string } }
    ).getResponse?.();
    if (!response?.code) throw error;
    draft.reader.errors.push(
      issue(
        response.code,
        response.code === 'VEHICLE_PURCHASE_SELLER_INVOICE_MISSING'
          ? 'seller_invoice_number'
          : 'tax_basis',
        response.message ?? response.code,
      ),
    );
  }
}

function addCarWarnings(
  draft: Draft,
  car: {
    vehicle: OpeningVehicle;
    site: OpeningSite;
    role: VehicleInventoryRole;
    basis: VehiclePurchaseTaxBasis;
    receivedOn: string;
    price: Prisma.Decimal;
  },
): void {
  if (car.price.isZero()) {
    draft.warnings.push(
      issue(
        'IMPORT_VEHICLE_STOCK_NO_PRICE',
        'purchase_price',
        'no purchase price: check that the car is really there',
      ),
    );
  }
  if (car.vehicle.year <= 0) {
    draft.warnings.push(
      issue(
        'IMPORT_VEHICLE_STOCK_YEAR_UNKNOWN',
        'vehicle_external_id',
        'the model year is unknown',
      ),
    );
  }
  if (
    isNewOrDemo(car.role) &&
    car.basis === VehiclePurchaseTaxBasis.PRIVATE_SELLER
  ) {
    draft.warnings.push(
      issue(
        'IMPORT_VEHICLE_STOCK_NEW_FROM_PRIVATE',
        'tax_basis',
        'a new or demo car from a private person is sold with standard VAT',
      ),
    );
  }
  // Germany had 16 % VAT in the second half of 2020: the file carries the gross at today's rate.
  if (
    car.site.countryIso === 'DE' &&
    car.basis === VehiclePurchaseTaxBasis.VAT_SHOWN &&
    car.receivedOn >= '2020-07-01' &&
    car.receivedOn <= '2020-12-31'
  ) {
    draft.warnings.push(
      issue(
        'IMPORT_VEHICLE_STOCK_OTHER_VAT_RATE',
        'purchase_price',
        "the gross value differs from the seller's invoice",
      ),
    );
  }
}

export function planOpeningRow(
  rowNo: number,
  record: Record<string, string>,
  mapping: Record<string, string>,
  ctx: OpeningPlanContext,
): DryRunRowResult {
  const draft: Draft = {
    reader: new OpeningRowReader(record, mapping),
    warnings: [],
  };
  const reader = draft.reader;
  const externalId = reader.required('external_id');
  const decided = decidedByExternalId(rowNo, externalId, ctx);
  if (decided) return decided;
  const vehicle = resolveVehicle(draft, ctx, rowNo);
  const place = resolveSite(draft, ctx);
  const role = readRole(reader);
  const basis = reader.choice('tax_basis', TAX_BASES);
  const receivedOn = reader.day('received_on', ctx.cutoverDate);
  const price = reader.amount('purchase_price');
  const seller = basis ? sellerFromFile(draft, ctx, basis) : null;
  const invoiceNumber = reader.text('seller_invoice_number');
  if (seller && role && basis) {
    checkTaxAnswer(draft, seller, role, basis, invoiceNumber);
  }
  if (
    reader.errors.length > 0 ||
    !vehicle ||
    !place ||
    !role ||
    !basis ||
    !receivedOn ||
    !price ||
    !seller
  ) {
    return errorRow(rowNo, externalId || null, reader.errors, draft.warnings);
  }
  addCarWarnings(draft, {
    vehicle,
    site: place.site,
    role,
    basis,
    receivedOn,
    price,
  });
  const payload: OpeningPayload = {
    external_id: externalId,
    vehicle_id: vehicle.id,
    site_id: place.site.id,
    location_id: place.lotId,
    inventory_role: role,
    tax_basis: basis,
    received_on: receivedOn,
    purchase_price: price.toFixed(2),
    net_value: price
      .sub(deductibleInputVat(price, basis, place.site.vatRate))
      .toFixed(2),
    seller_type: seller.type,
    vendor_id: seller.vendorId,
    customer_id: seller.customerId,
    seller_invoice_number: invoiceNumber || null,
    replaces_entity_id: ctx.cancelledByExternalId.get(externalId),
  };
  return {
    row_no: rowNo,
    external_id: externalId,
    action: ImportRowAction.CREATE,
    entity_id: null,
    errors: [],
    warnings: draft.warnings,
    normalized: {
      ...payload,
      // Shown by the dry run so that a person can check the car is there.
      vin: vehicle.vin,
      site_code: reader.text('site_code'),
    },
  };
}

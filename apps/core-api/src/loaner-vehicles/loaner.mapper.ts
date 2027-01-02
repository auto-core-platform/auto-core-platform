import type {
  LoanerClaimRule,
  Customer,
  LegalEntity,
  LoanerBooking,
  LoanerBookingDriver,
  LoanerBookingStatus,
  LoanerVehicle,
  LoanerVehicleStatus,
  Vehicle,
} from '@prisma/client';
import type { LoanerDriverResponseDto } from './dto/loaner-driver.dto.js';
import { getLoanerNow } from './loaner-clock.js';
import {
  isLoanerPickerlLoaded,
  resolveLoanerPickerl,
  type LoanerPickerl,
  type LoanerPickerlVehicle,
} from './loaner-pickerl.js';

type LoanerVehicleWithVehicle = LoanerVehicle & {
  vehicle?: Pick<Vehicle, 'id' | 'make' | 'model' | 'year' | 'plate' | 'vin'> &
    Partial<Pick<Vehicle, 'customer_id'>> &
    LoanerPickerlVehicle;
};

type LoanerBookingWithRelations = LoanerBooking & {
  customer?: Pick<
    Customer,
    'id' | 'first_name' | 'last_name' | 'company_name'
  > &
    Partial<
      Pick<
        Customer,
        | 'phone'
        | 'address_street'
        | 'address_zip'
        | 'address_city'
        | 'address_country'
      >
    >;
  licence_checked_by?: { id: string; name: string } | null;
  drivers?: LoanerBookingDriver[];
  loaner_vehicle?: Pick<LoanerVehicle, 'id' | 'display_name' | 'site_id'> &
    Partial<Pick<LoanerVehicle, 'daily_rate_cents' | 'insurance_note'>> & {
      vehicle?: Pick<
        Vehicle,
        'id' | 'make' | 'model' | 'year' | 'plate' | 'vin'
      > &
        Partial<LoanerPickerlVehicle>;
      site?: { legal_entity: LoanerLegalEntityRow } | null;
    };
  workshop_order?: { id: string; order_number: string } | null;
};

type LoanerLegalEntityRow = Pick<
  LegalEntity,
  | 'name'
  | 'address_street'
  | 'address_line2'
  | 'address_zip'
  | 'address_city'
  | 'phone'
  | 'email'
  | 'vat_id'
>;

export type LoanerVehicleResponse = {
  id: string;
  siteId: string;
  vehicleId: string;
  displayName: string;
  status: LoanerVehicleStatus;
  dailyRateCents?: number | null;
  insuranceNote?: string | null;
  tankLiters: number | null;
  insuranceValidUntil: string | null;
  pickerl: LoanerPickerl | null;
  active: boolean;
  prepareAfterReturn: boolean;
  openOrderNumber?: string;
  openOrderPeriods?: { orderNumber: string; from: Date; to?: Date }[];
  createdAt: Date;
  updatedAt: Date;
  vehicle?: {
    id: string;
    make: string;
    model: string;
    year: number;
    plate: string | null;
    vin: string | null;
  };
};

export type LoanerBookingResponse = {
  id: string;
  loanerVehicleId: string;
  workshopOrderId: string | null;
  customerId?: string;
  plannedFrom: Date;
  plannedTo: Date;
  status: LoanerBookingStatus;
  handedOverAt: Date | null;
  returnedAt: Date | null;
  odometerOut: number | null;
  odometerIn: number | null;
  fuelOut: number | null;
  fuelIn: number | null;
  damageNotesOut: string | null;
  damageNotesIn: string | null;
  damageClaimDueOn: string | null;
  damageClaimRule: LoanerClaimRule | null;
  driverLicenceChecked?: boolean;
  licenceCheckedById?: string | null;
  notes?: string | null;
  abroadAllowed?: boolean;
  abroadCountries?: string | null;
  drivers?: LoanerDriverResponseDto[];
  dailyRateCents?: number | null;
  dailyRateReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
  feeOutcome?: 'ATTACHED' | 'NOT_CHARGED' | 'NO_ORDER' | 'ORDER_INVOICED';
  vehicleStatus?: LoanerVehicleStatus;
  customer?: {
    id: string;
    firstName: string;
    lastName: string;
    companyName: string | null;
    phone?: string | null;
    addressStreet?: string | null;
    addressZip?: string | null;
    addressCity?: string | null;
    addressCountry?: string | null;
  };
  licenceCheckedByName?: string | null;
  contact?: { at: Date; by: string | null; note: string | null } | null;
  loanerVehicle?: {
    id: string;
    displayName: string;
    siteId: string;
    dailyRateCents?: number | null;
    insuranceNote?: string | null;
    pickerl?: LoanerPickerl | null;
    vehicle: {
      make: string;
      model: string;
      year: number;
      plate: string | null;
      vin: string | null;
    } | null;
    legalEntity?: {
      name: string;
      addressStreet: string | null;
      addressLine2: string | null;
      addressZip: string | null;
      addressCity: string | null;
      phone: string | null;
      email: string | null;
      vatId: string | null;
    } | null;
  };
  workshopOrder?: { id: string; orderNumber: string } | null;
};

/** Rates and the insurance note are commercial data: they need `customer.read` like the customer block. */
export function mapLoanerVehicle(
  row: LoanerVehicleWithVehicle,
  canReadCustomer: boolean,
): LoanerVehicleResponse {
  return {
    id: row.id,
    siteId: row.site_id,
    vehicleId: row.vehicle_id,
    displayName: row.display_name,
    status: row.status,
    ...(canReadCustomer
      ? {
          dailyRateCents: row.daily_rate_cents,
          insuranceNote: row.insurance_note,
        }
      : {}),
    tankLiters: row.tank_liters ?? null,
    insuranceValidUntil:
      row.insurance_valid_until?.toISOString().slice(0, 10) ?? null,
    pickerl: row.vehicle
      ? resolveLoanerPickerl(row.vehicle, getLoanerNow())
      : null,
    // Sold or reassigned to a customer: retired from the fleet once it is no longer out (AUT-3982).
    active:
      row.active && (row.status === 'ON_LOAN' || !row.vehicle?.customer_id),
    prepareAfterReturn: row.prepare_after_return,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.vehicle
      ? {
          vehicle: {
            id: row.vehicle.id,
            make: row.vehicle.make,
            model: row.vehicle.model,
            year: row.vehicle.year,
            plate: row.vehicle.plate,
            vin: row.vehicle.vin,
          },
        }
      : {}),
  };
}

function mapLoanerLegalEntity(
  entity: LoanerLegalEntityRow | undefined,
): NonNullable<LoanerBookingResponse['loanerVehicle']>['legalEntity'] {
  if (!entity) return null;
  return {
    name: entity.name,
    addressStreet: entity.address_street,
    addressLine2: entity.address_line2,
    addressZip: entity.address_zip,
    addressCity: entity.address_city,
    phone: entity.phone,
    email: entity.email,
    vatId: entity.vat_id,
  };
}

type BookingCustomerData = Pick<
  LoanerBookingResponse,
  | 'customerId'
  | 'driverLicenceChecked'
  | 'licenceCheckedById'
  | 'licenceCheckedByName'
  | 'notes'
  | 'abroadAllowed'
  | 'abroadCountries'
  | 'dailyRateCents'
  | 'dailyRateReason'
  | 'customer'
  | 'contact'
>;

/** A call made before the hand-over was about the pickup; it says nothing about the loan now running. */
function mapBookingContact(
  row: LoanerBookingWithRelations,
): LoanerBookingResponse['contact'] {
  const at = row.contacted_at;
  if (!at || (row.handed_over_at && at < row.handed_over_at)) return null;
  return { at, by: row.contacted_by_name, note: row.contact_note };
}

/** Fields that exist only with `customer.read`. */
function mapBookingCustomerData(
  row: LoanerBookingWithRelations,
): BookingCustomerData {
  return {
    customerId: row.customer_id,
    driverLicenceChecked: row.driver_licence_checked,
    licenceCheckedById: row.licence_checked_by_id,
    licenceCheckedByName: row.licence_checked_by?.name ?? null,
    notes: row.notes,
    abroadAllowed: row.abroad_allowed,
    abroadCountries: row.abroad_countries,
    dailyRateCents: row.agreed_daily_rate_cents,
    dailyRateReason: row.daily_rate_reason,
    contact: mapBookingContact(row),
    ...(row.customer
      ? {
          customer: {
            id: row.customer.id,
            firstName: row.customer.first_name,
            lastName: row.customer.last_name,
            companyName: row.customer.company_name,
            phone: row.customer.phone ?? null,
            addressStreet: row.customer.address_street ?? null,
            addressZip: row.customer.address_zip ?? null,
            addressCity: row.customer.address_city ?? null,
            addressCountry: row.customer.address_country ?? null,
          },
        }
      : {}),
  };
}

function mapBookingDriver(
  driver: LoanerBookingDriver,
): LoanerDriverResponseDto {
  return {
    isCustomer: driver.is_customer,
    name: driver.name,
    addressStreet: driver.address_street,
    addressZip: driver.address_zip,
    addressCity: driver.address_city,
    addressCountry: driver.address_country,
    licenceClass: driver.licence_class,
    licenceValidUntil:
      driver.licence_valid_until?.toISOString().slice(0, 10) ?? null,
    licenceNoExpiry: driver.licence_no_expiry,
  };
}

function mapBookingLoanerVehicle(
  loanerVehicle: NonNullable<LoanerBookingWithRelations['loaner_vehicle']>,
  canReadCustomer: boolean,
): NonNullable<LoanerBookingResponse['loanerVehicle']> {
  return {
    id: loanerVehicle.id,
    displayName: loanerVehicle.display_name,
    siteId: loanerVehicle.site_id,
    ...(canReadCustomer
      ? {
          dailyRateCents: loanerVehicle.daily_rate_cents ?? null,
          insuranceNote: loanerVehicle.insurance_note ?? null,
          legalEntity: mapLoanerLegalEntity(loanerVehicle.site?.legal_entity),
        }
      : {}),
    // Only the detail loads the inspection records.
    ...(isLoanerPickerlLoaded(loanerVehicle.vehicle)
      ? {
          pickerl: resolveLoanerPickerl(loanerVehicle.vehicle, getLoanerNow()),
        }
      : {}),
    vehicle: loanerVehicle.vehicle
      ? {
          make: loanerVehicle.vehicle.make,
          model: loanerVehicle.vehicle.model,
          year: loanerVehicle.vehicle.year,
          plate: loanerVehicle.vehicle.plate,
          vin: loanerVehicle.vehicle.vin,
        }
      : null,
  };
}

/**
 * Customer reference, contact data, free-text notes, licence-check data and commercial vehicle data need
 * `customer.read`; without it the keys are omitted, not nulled (ADR-0014 §8.2, AUT-2493). Drivers and their
 * licence data additionally need the right to edit loaner bookings (AUT-3990).
 */
export function mapLoanerBooking(
  row: LoanerBookingWithRelations,
  canReadCustomer: boolean,
  canReadDrivers = false,
): LoanerBookingResponse {
  return {
    id: row.id,
    loanerVehicleId: row.loaner_vehicle_id,
    workshopOrderId: row.workshop_order_id,
    plannedFrom: row.planned_from,
    plannedTo: row.planned_to,
    status: row.status,
    handedOverAt: row.handed_over_at,
    returnedAt: row.returned_at,
    odometerOut: row.odometer_out,
    odometerIn: row.odometer_in,
    fuelOut: row.fuel_out,
    fuelIn: row.fuel_in,
    damageNotesOut: row.damage_notes_out,
    damageNotesIn: row.damage_notes_in,
    damageClaimDueOn:
      row.damage_claim_due_on?.toISOString().slice(0, 10) ?? null,
    damageClaimRule: row.damage_claim_rule,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(canReadCustomer ? mapBookingCustomerData(row) : {}),
    ...(canReadCustomer && canReadDrivers && row.drivers
      ? { drivers: row.drivers.map(mapBookingDriver) }
      : {}),
    ...(row.loaner_vehicle
      ? {
          loanerVehicle: mapBookingLoanerVehicle(
            row.loaner_vehicle,
            canReadCustomer,
          ),
        }
      : {}),
    ...(row.workshop_order
      ? {
          workshopOrder: {
            id: row.workshop_order.id,
            orderNumber: row.workshop_order.order_number,
          },
        }
      : {}),
  };
}

export type WorkshopOrderLoanerBookingSummary = {
  id: string;
  status: LoanerBookingStatus;
  plannedFrom: Date;
  plannedTo: Date;
  loanerVehicleId: string;
  displayName: string;
  vehicleMake: string | null;
  vehicleModel: string | null;
  vehiclePlate: string | null;
  loanerVehicleStatus: LoanerVehicleStatus;
};

export function mapWorkshopOrderLoanerBookingSummary(
  bookings: Array<
    LoanerBooking & {
      loaner_vehicle?: LoanerVehicle & {
        vehicle?: Pick<Vehicle, 'make' | 'model' | 'plate'>;
      };
    }
  >,
): WorkshopOrderLoanerBookingSummary | undefined {
  const booking = bookings[0];
  if (!booking?.loaner_vehicle) {
    return undefined;
  }

  return {
    id: booking.id,
    status: booking.status,
    plannedFrom: booking.planned_from,
    plannedTo: booking.planned_to,
    loanerVehicleId: booking.loaner_vehicle_id,
    displayName: booking.loaner_vehicle.display_name,
    vehicleMake: booking.loaner_vehicle.vehicle?.make ?? null,
    vehicleModel: booking.loaner_vehicle.vehicle?.model ?? null,
    vehiclePlate: booking.loaner_vehicle.vehicle?.plate ?? null,
    loanerVehicleStatus: booking.loaner_vehicle.status,
  };
}

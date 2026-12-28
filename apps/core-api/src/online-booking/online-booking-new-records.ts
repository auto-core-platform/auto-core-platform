import { formatPlate, normalizePlate } from '../vehicle/vehicle-plate.util.js';
import type { AcceptNewCustomerDto } from './dto/online-booking-accept-records.dto.js';
import type { AcceptBookingRequestDto } from './dto/online-booking-requests.dto.js';
import { splitName } from './online-booking-match.js';

type RequestedCustomer = {
  customer_name: string;
  email_normalized: string;
  phone: string | null;
};

/** AUT-3807: what a new customer is stored with: the staff correction where one was sent, else the request. */
export function newCustomerValues(
  request: RequestedCustomer,
  edits: AcceptNewCustomerDto = {},
) {
  const requested = splitName(request.customer_name);
  return {
    firstName: edits.firstName ?? requested.first,
    lastName: edits.lastName ?? requested.last,
    companyName: edits.companyName ?? request.customer_name.trim(),
    email: edits.email === undefined ? request.email_normalized : edits.email,
    phone: edits.phone === undefined ? request.phone : edits.phone || null,
  };
}

/** AUT-3807: the plate to look up and store, and its comparison key. */
export function acceptedPlate(
  request: { plate: string; plate_normalized: string },
  dto: AcceptBookingRequestDto,
) {
  const edited = dto.newVehicle?.plate;
  return {
    plate: formatPlate(edited ?? request.plate),
    key: (edited && normalizePlate(edited)) || request.plate_normalized,
    stored: normalizePlate(edited ?? request.plate),
  };
}

/** AUT-3807: a corrected number of a new customer must not leave the mistyped one as the order's callback number. */
export function requesterWithCorrectedPhone<T extends RequestedCustomer>(
  request: T,
  dto: AcceptBookingRequestDto,
): T {
  const phone = dto.customerId ? undefined : dto.newCustomer?.phone;
  return phone === undefined ? request : { ...request, phone };
}

import { UnprocessableEntityException } from '@nestjs/common';
import { VehicleListingVatDisplay, VehicleTaxScheme } from '@prisma/client';
import { vehicleTaxScheme } from '../../vehicle-stock/vehicle-tax.js';

export const VEHICLE_LISTING_MARGIN_NOT_APPLICABLE =
  'VEHICLE_LISTING_MARGIN_NOT_APPLICABLE';

type TaxedVehicle = Parameters<typeof vehicleTaxScheme>[0];

/** AUT-3579: an advert must not show the margin scheme for a car that is invoiced with standard VAT. */
export function assertListingVatDisplay(
  vehicle: TaxedVehicle,
  requested: VehicleListingVatDisplay | null | undefined,
): void {
  if (
    requested === VehicleListingVatDisplay.MARGIN &&
    vehicleTaxScheme(vehicle) === VehicleTaxScheme.STANDARD
  ) {
    throw new UnprocessableEntityException({
      code: VEHICLE_LISTING_MARGIN_NOT_APPLICABLE,
      message: 'This vehicle is sold with standard VAT, not the margin scheme.',
    });
  }
}

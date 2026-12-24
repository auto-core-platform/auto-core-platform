import { DEALER_INVENTORY_ROLES } from '../../site/site.constants.js';
import { UnprocessableEntityException } from '@nestjs/common';
import {
  VehicleInventoryRole,
  VehicleListingDesiredState,
  VehicleListingVatDisplay,
  VehicleStockStatus,
} from '@prisma/client';
import { Prisma } from '@prisma/client';

import Decimal = Prisma.Decimal;

export interface ListingActiveReadinessListing {
  price_gross_eur: Decimal | null;
  vat_display: VehicleListingVatDisplay | null;
  nova_included_confirmed: boolean;
  mandatory_fees_included_confirmed: boolean;
}

export interface ListingActiveReadinessVehicle {
  inventory_role: VehicleInventoryRole;
  stock_status: VehicleStockStatus | null;
}

export type ListingReadinessFieldIssue = {
  field: string;
  message: string;
  code: string;
};

export function listListingOfferFieldReadinessIssues(
  listing: ListingActiveReadinessListing,
  capabilities: { nova: boolean } | null = null,
): ListingReadinessFieldIssue[] {
  const issues: ListingReadinessFieldIssue[] = [];

  if (!listing.price_gross_eur || listing.price_gross_eur.lte(0)) {
    issues.push({
      field: 'price_gross_eur',
      code: 'LISTING_PRICE_REQUIRED',
      message: 'A gross asking price greater than zero is required.',
    });
  }
  if (!listing.vat_display) {
    issues.push({
      field: 'vat_display',
      code: 'LISTING_VAT_DISPLAY_REQUIRED',
      message: 'VAT display (STANDARD or MARGIN) must be confirmed.',
    });
  }
  if (capabilities?.nova !== false && !listing.nova_included_confirmed) {
    issues.push({
      field: 'nova_included_confirmed',
      code: 'LISTING_NOVA_CONFIRMATION_REQUIRED',
      message: 'NoVA inclusion must be confirmed for an active offer.',
    });
  }
  if (!listing.mandatory_fees_included_confirmed) {
    issues.push({
      field: 'mandatory_fees_included_confirmed',
      code: 'LISTING_MANDATORY_FEES_CONFIRMATION_REQUIRED',
      message:
        'Mandatory fees inclusion must be confirmed for an active offer.',
    });
  }

  return issues;
}

export function listListingVehicleActivationReadinessIssues(
  vehicle: ListingActiveReadinessVehicle,
): ListingReadinessFieldIssue[] {
  const issues: ListingReadinessFieldIssue[] = [];

  if (
    !(DEALER_INVENTORY_ROLES as readonly (string | null)[]).includes(
      vehicle.inventory_role,
    )
  ) {
    issues.push({
      field: 'vehicle.inventory_role',
      code: 'LISTING_VEHICLE_NOT_USED',
      message: 'Vehicle must be dealer stock to activate a listing offer.',
    });
  }
  if (vehicle.stock_status !== VehicleStockStatus.IN_STOCK) {
    issues.push({
      field: 'vehicle.stock_status',
      code: 'LISTING_VEHICLE_NOT_IN_STOCK',
      message:
        'Vehicle stock status must be IN_STOCK to activate a listing offer.',
    });
  }

  return issues;
}

export function listListingActiveReadinessIssues(
  desiredState: VehicleListingDesiredState,
  listing: ListingActiveReadinessListing,
  vehicle: ListingActiveReadinessVehicle,
  capabilities: { nova: boolean } | null = null,
): ListingReadinessFieldIssue[] {
  if (desiredState !== VehicleListingDesiredState.ACTIVE) {
    return [];
  }

  return [
    ...listListingVehicleActivationReadinessIssues(vehicle),
    ...listListingOfferFieldReadinessIssues(listing, capabilities),
  ];
}

export function assertListingChannelActiveReadiness(
  desiredState: VehicleListingDesiredState,
  listing: ListingActiveReadinessListing,
  vehicle: ListingActiveReadinessVehicle,
  capabilities: { nova: boolean } | null = null,
): void {
  const fieldIssues = listListingActiveReadinessIssues(
    desiredState,
    listing,
    vehicle,
    capabilities,
  );
  if (fieldIssues.length > 0) {
    throw new UnprocessableEntityException({
      code: 'VEHICLE_LISTING_NOT_READY',
      message: 'Listing is not ready for an active marketplace offer.',
      issues: fieldIssues.map((row) => row.message),
      field_issues: fieldIssues,
    });
  }
}

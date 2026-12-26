import { UnprocessableEntityException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AnkaufvertragCountry } from './ankaufvertrag-text.js';
import type {
  AnkaufvertragFacts,
  AnkaufvertragParty,
} from './ankaufvertrag-snapshot.js';

export const PURCHASE_CONTRACT_INCLUDE = {
  vehicle: true,
  vendor: true,
  customer: true,
  site: { include: { legal_entity: true } },
} satisfies Prisma.VehiclePurchaseInclude;

export type ContractPurchase = Prisma.VehiclePurchaseGetPayload<{
  include: typeof PURCHASE_CONTRACT_INCLUDE;
}>;

function refusal(code: string, message: string): UnprocessableEntityException {
  return new UnprocessableEntityException({ code, message });
}

/** A contract exists for a car that is bought directly; trade-ins are part of the sales contract. */
export function assertContractPurchase(purchase: {
  acquisition_kind: ContractPurchase['acquisition_kind'];
  status: ContractPurchase['status'];
}): void {
  if (
    purchase.acquisition_kind !== 'DIRECT' ||
    purchase.status === 'CANCELLED'
  ) {
    throw refusal(
      'PURCHASE_CONTRACT_UNAVAILABLE',
      'A purchase contract is only available for a direct purchase that is not cancelled.',
    );
  }
}

function privateOrBusinessSeller(
  purchase: ContractPurchase,
): AnkaufvertragParty & { business: boolean } {
  const { vendor, customer } = purchase;
  const source = purchase.seller_type === 'VENDOR' ? vendor : customer;
  if (!source) {
    throw refusal(
      'PURCHASE_CONTRACT_SELLER_REQUIRED',
      'Choose the seller first.',
    );
  }
  const business = 'name' in source || source.type === 'COMPANY';
  const name =
    'name' in source
      ? source.name
      : (source.type === 'COMPANY' && source.company_name) ||
        `${source.first_name} ${source.last_name}`.trim();
  return {
    business,
    name,
    address_street: source.address_street,
    address_zip: source.address_zip,
    address_city: source.address_city,
    address_country: source.address_country,
    vat_id: business ? source.vat_id : null,
  };
}

function dealership(purchase: ContractPurchase): {
  country: AnkaufvertragCountry;
  legalEntityId: string;
  buyer: AnkaufvertragFacts['buyer'];
} {
  const entity = purchase.site?.legal_entity;
  if (!entity || (entity.country_iso !== 'AT' && entity.country_iso !== 'DE')) {
    throw refusal(
      'PURCHASE_CONTRACT_COUNTRY_UNSUPPORTED',
      'A purchase contract is available for dealerships in Austria and Germany.',
    );
  }
  return {
    country: entity.country_iso,
    legalEntityId: entity.id,
    buyer: {
      name: entity.name,
      address_street:
        [entity.address_street, entity.address_line2]
          .filter(Boolean)
          .join(', ') || null,
      address_zip: entity.address_zip,
      address_city: entity.address_city,
      address_country: entity.country_iso,
      vat_id: entity.vat_id,
      registration_number: entity.registration_number,
    },
  };
}

function vehicleFacts(
  purchase: ContractPurchase,
): AnkaufvertragFacts['vehicle'] {
  const vin = purchase.vin?.trim();
  if (!vin) {
    throw refusal('PURCHASE_CONTRACT_VIN_REQUIRED', 'Enter the VIN first.');
  }
  if (purchase.mileage === null) {
    throw refusal(
      'PURCHASE_CONTRACT_MILEAGE_REQUIRED',
      'Enter the mileage first.',
    );
  }
  return {
    make: purchase.make,
    model: purchase.model,
    year: purchase.year,
    vin,
    plate: purchase.plate,
    color: purchase.color,
    mileage: purchase.mileage,
    first_registration_date:
      purchase.first_registration_date?.toISOString().slice(0, 10) ?? null,
  };
}

function loanFacts(purchase: ContractPurchase): AnkaufvertragFacts['loan'] {
  if (!purchase.loan_open) return null;
  if (!purchase.loan_bank || !purchase.loan_amount) {
    throw refusal(
      'PURCHASE_CONTRACT_LOAN_INCOMPLETE',
      'An open loan needs the bank and the amount.',
    );
  }
  return {
    bank: purchase.loan_bank,
    amount_eur: purchase.loan_amount.toFixed(2),
  };
}

function declarationFacts(purchase: ContractPurchase) {
  const { payment_way, loan_open, key_count } = purchase;
  if (payment_way === null || loan_open === null || key_count === null) {
    throw refusal(
      'PURCHASE_CONTRACT_DETAILS_REQUIRED',
      'Enter way of payment, loan and number of keys first.',
    );
  }
  return {
    payment_way,
    loan: loanFacts(purchase),
    known_accidents: purchase.known_accidents,
    known_defects: purchase.known_defects,
    key_count,
    handed_over_documents: purchase.handed_over_documents,
  };
}

/** Every guard of the contract; returns the facts without the branding, which is read separately. */
export function resolveAnkaufvertragFacts(purchase: ContractPurchase): {
  legalEntityId: string;
  facts: Omit<AnkaufvertragFacts, 'branding'>;
} {
  assertContractPurchase(purchase);
  const { country, legalEntityId, buyer } = dealership(purchase);
  return {
    legalEntityId,
    facts: {
      country,
      purchase_number: purchase.purchase_number,
      seller: privateOrBusinessSeller(purchase),
      buyer,
      vehicle: vehicleFacts(purchase),
      price_eur: purchase.purchase_price.toFixed(2),
      ...declarationFacts(purchase),
    },
  };
}

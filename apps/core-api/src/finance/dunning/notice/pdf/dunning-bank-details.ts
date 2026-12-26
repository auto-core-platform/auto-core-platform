import { UnprocessableEntityException } from '@nestjs/common';

/** A letter without an IBAN cannot be paid, so it is neither approved nor rendered. */
export function assertDunningBankDetails(seller: {
  iban?: string | null;
}): void {
  if (!seller.iban?.trim()) {
    throw new UnprocessableEntityException({
      code: 'DUNNING_BANK_DETAILS_MISSING',
      message: "The legal entity's bank details (IBAN) are missing.",
    });
  }
}

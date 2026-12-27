import { ConflictException } from '@nestjs/common';

export const LEGAL_ENTITY_ERROR_CODES = {
  NAME_TAKEN: 'LEGAL_ENTITY_NAME_TAKEN',
  HAS_ACTIVE_SITES: 'LEGAL_ENTITY_HAS_ACTIVE_SITES',
  SHOP_SUPPLIES_REVENUE_GROUP_INVALID: 'SHOP_SUPPLIES_REVENUE_GROUP_INVALID',
} as const;

export function activeSitesConflict(): ConflictException {
  return new ConflictException({
    code: LEGAL_ENTITY_ERROR_CODES.HAS_ACTIVE_SITES,
    message: 'Cannot deactivate a legal entity that still has an active site.',
  });
}

export const LEGAL_ENTITY_BANK_ACCOUNT_ERROR_CODES = {
  IBAN_IN_USE: 'LEGAL_ENTITY_IBAN_IN_USE',
  IBAN_INVALID: 'LEGAL_ENTITY_BANK_ACCOUNT_IBAN_INVALID',
} as const;

export function ibanInUseConflict(): ConflictException {
  return new ConflictException({
    code: LEGAL_ENTITY_BANK_ACCOUNT_ERROR_CODES.IBAN_IN_USE,
    field: 'iban',
    field_issues: [
      {
        field: 'iban',
        code: LEGAL_ENTITY_BANK_ACCOUNT_ERROR_CODES.IBAN_IN_USE,
      },
    ],
    message: 'This IBAN already belongs to a legal entity of this tenant.',
  });
}

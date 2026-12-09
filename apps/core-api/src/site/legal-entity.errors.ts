import { ConflictException } from '@nestjs/common';

export const LEGAL_ENTITY_ERROR_CODES = {
  NAME_TAKEN: 'LEGAL_ENTITY_NAME_TAKEN',
  HAS_ACTIVE_SITES: 'LEGAL_ENTITY_HAS_ACTIVE_SITES',
} as const;

export function activeSitesConflict(): ConflictException {
  return new ConflictException({
    code: LEGAL_ENTITY_ERROR_CODES.HAS_ACTIVE_SITES,
    message: 'Cannot deactivate a legal entity that still has an active site.',
  });
}

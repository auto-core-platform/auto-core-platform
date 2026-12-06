import { ForbiddenException } from '@nestjs/common';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { assertCreditNoteReadRole } from './credit-note-read-access.js';

function ctx(role: string | undefined): TenantContextService {
  return {
    getAuthenticatedUser: () => (role ? { role } : undefined),
  } as unknown as TenantContextService;
}

describe('assertCreditNoteReadRole role matrix', () => {
  it.each(['OWNER', 'ADMIN', 'SALES', 'ACCOUNTING'])(
    'admits %s',
    (role) => {
      expect(() => assertCreditNoteReadRole(ctx(role))).not.toThrow();
    },
  );

  it.each(['TECH', 'DEMO', 'UNKNOWN', undefined])(
    'refuses %s with 403',
    (role) => {
      expect(() => assertCreditNoteReadRole(ctx(role))).toThrow(
        ForbiddenException,
      );
    },
  );
});

import { ForbiddenException } from '@nestjs/common';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  assertInspectionImportReadAccess,
  assertInspectionImportWriteAccess,
} from './inspection-exchange.authorization.js';

function contextWithRole(role: string | undefined): TenantContextService {
  return {
    getAuthenticatedUser: () => (role ? { role } : undefined),
  } as unknown as TenantContextService;
}

describe('inspection-exchange authorization', () => {
  it.each(['OWNER', 'ADMIN', 'SALES', 'DEMO'])(
    'allows %s to read inspection imports',
    (role) => {
      expect(() =>
        assertInspectionImportReadAccess(contextWithRole(role)),
      ).not.toThrow();
    },
  );

  it.each(['TECH', 'ACCOUNTING', undefined])(
    'forbids %s from reading inspection imports',
    (role) => {
      expect(() =>
        assertInspectionImportReadAccess(contextWithRole(role)),
      ).toThrow(ForbiddenException);
    },
  );

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'allows %s to write inspection imports',
    (role) => {
      expect(() =>
        assertInspectionImportWriteAccess(contextWithRole(role)),
      ).not.toThrow();
    },
  );

  it.each(['DEMO', 'TECH', 'ACCOUNTING', undefined])(
    'forbids %s from writing inspection imports',
    (role) => {
      expect(() =>
        assertInspectionImportWriteAccess(contextWithRole(role)),
      ).toThrow(ForbiddenException);
    },
  );
});

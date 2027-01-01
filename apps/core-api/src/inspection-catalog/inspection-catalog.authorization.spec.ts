import { ForbiddenException } from '@nestjs/common';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  assertCatalogueActivationAccess,
  assertCatalogueReadAccess,
  assertFindingReferenceWriteAccess,
} from './inspection-catalog.authorization.js';

function ctx(role: string): TenantContextService {
  return {
    getAuthenticatedUser: () => ({ role }),
  } as unknown as TenantContextService;
}

describe('inspection-catalog authorization (S30)', () => {
  it('allows valid TenantMemberRole values on read and rejects invalid/excluded roles', () => {
    for (const role of ['OWNER', 'ADMIN', 'SALES', 'DEMO']) {
      expect(() => assertCatalogueReadAccess(ctx(role))).not.toThrow();
    }
    for (const role of [
      'ACCOUNTING',
      'TECH',
      'MECHANIC',
      'PARTS_CLERK',
      'SERVICE_ADVISOR',
    ]) {
      expect(() => assertCatalogueReadAccess(ctx(role))).toThrow(
        ForbiddenException,
      );
    }
  });

  it('rejects DEMO on finding reference writes while allowing OWNER/ADMIN/SALES', () => {
    for (const role of ['OWNER', 'ADMIN', 'SALES']) {
      expect(() => assertFindingReferenceWriteAccess(ctx(role))).not.toThrow();
    }
    expect(() => assertFindingReferenceWriteAccess(ctx('DEMO'))).toThrow(
      ForbiddenException,
    );
    expect(() => assertFindingReferenceWriteAccess(ctx('ACCOUNTING'))).toThrow(
      ForbiddenException,
    );
  });

  it('restricts activation to OWNER/ADMIN', () => {
    expect(() => assertCatalogueActivationAccess(ctx('OWNER'))).not.toThrow();
    expect(() => assertCatalogueActivationAccess(ctx('ADMIN'))).not.toThrow();
    expect(() => assertCatalogueActivationAccess(ctx('SALES'))).toThrow(
      ForbiddenException,
    );
  });
});

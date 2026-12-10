import { ForbiddenException, Injectable } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { loanerForbiddenWriteException } from './loaner.errors.js';

/**
 * Role permission (loaner.*) is enforced by the PermissionGuard from the operation table, the same
 * source as /me/permissions. This class only keeps the tenant scope check of the write paths.
 */
@Injectable()
export class LoanerVehiclesAuthorization {
  constructor(private readonly tenantContext: TenantContextService) {}

  assertWriteAccess(): void {
    const user = this.tenantContext.getAuthenticatedUser();
    if (!user?.tenantId) {
      throw loanerForbiddenWriteException();
    }
  }

  assertReadAccess(): void {
    const user = this.tenantContext.getAuthenticatedUser();
    if (!user?.tenantId && !user?.platformRole) {
      throw new ForbiddenException('Authentication required.');
    }
  }
}

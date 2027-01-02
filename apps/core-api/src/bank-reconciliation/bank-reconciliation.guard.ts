import { CanActivate, Injectable } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { financeFeatureFlagGuard } from '../finance/finance-feature-flag.guard.js';
import { assertBankReconciliationRole } from './bank-access.js';

/** Flag off => 404 for everybody. The role is checked by `BankReconciliationRoleGuard`. */
export class BankReconciliationEnabledGuard extends financeFeatureFlagGuard(
  'bank_reconciliation_enabled',
  () => undefined,
) {}

/** Runs after `PermissionGuard`, whose custom-role grant the role check accepts (AUT-4919). */
@Injectable()
export class BankReconciliationRoleGuard implements CanActivate {
  constructor(private readonly tenantContext: TenantContextService) {}

  canActivate(): boolean {
    assertBankReconciliationRole(this.tenantContext);
    return true;
  }
}

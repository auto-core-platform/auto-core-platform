import { financeFeatureFlagGuard } from '../finance/finance-feature-flag.guard.js';

export class BankReconciliationEnabledGuard extends financeFeatureFlagGuard(
  'bank_reconciliation_enabled',
) {}

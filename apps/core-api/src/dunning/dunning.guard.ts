import { financeFeatureFlagGuard } from '../finance/finance-feature-flag.guard.js';

/** Flag off => every dunning endpoint is 404. */
export class DunningEnabledGuard extends financeFeatureFlagGuard(
  'dunning_enabled',
) {}

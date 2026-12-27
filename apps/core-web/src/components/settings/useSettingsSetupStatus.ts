import { useTenantSetupStatus } from '@/api/tenant-setup'
import type { SettingsTab } from '@/pages/settings-page-tabs'
import { buildSetupStatus, type SetupStatus } from './settings-setup-status'

export type SettingsSetup = SetupStatus & { failed: boolean; retry: () => void }

/** Only members who see the admin tabs ask for the status, so other roles trigger no extra 403. */
export function useSettingsSetupStatus(visibleTabs: readonly SettingsTab[]): SettingsSetup {
  const enabled = visibleTabs.includes('legal-entities')
  const query = useTenantSetupStatus({ enabled })
  return {
    ...buildSetupStatus(enabled ? query.data : undefined),
    failed: enabled && query.isError && !query.data,
    retry: () => void query.refetch(),
  }
}

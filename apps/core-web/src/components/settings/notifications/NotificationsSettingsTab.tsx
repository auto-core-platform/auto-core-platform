import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { PushDeviceCard } from './PushDeviceCard'
import { PushPreferencesCard } from './PushPreferencesCard'
import { PushRoleDefaultsCard } from './PushRoleDefaultsCard'
import { PushTeamCard } from './PushTeamCard'
import { PushTestAndDevicesCard } from './PushTestAndDevicesCard'

/** Settings > Notifications: web push for the signed-in user (AUT-766, ADR-0033), plus defaults and overview for OWNER/ADMIN (AUT-2214). */
export function NotificationsSettingsTab() {
  const manageDefaults = can(useAccess(), 'notification.defaults.manage')
  return (
    <div className="space-y-6">
      <PushDeviceCard />
      <PushPreferencesCard />
      <PushTestAndDevicesCard />
      {manageDefaults ? (
        <>
          <PushRoleDefaultsCard />
          <PushTeamCard />
        </>
      ) : null}
    </div>
  )
}

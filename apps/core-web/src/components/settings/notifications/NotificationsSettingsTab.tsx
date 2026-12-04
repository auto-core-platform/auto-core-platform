import { PushDeviceCard } from './PushDeviceCard'
import { PushPreferencesCard } from './PushPreferencesCard'
import { PushTestAndDevicesCard } from './PushTestAndDevicesCard'

/** Settings > Notifications: web push for the signed-in user (AUT-766, ADR-0033). Open to every role. */
export function NotificationsSettingsTab() {
  return (
    <div className="space-y-6">
      <PushDeviceCard />
      <PushPreferencesCard />
      <PushTestAndDevicesCard />
    </div>
  )
}

import type { NotificationEventType } from '@prisma/client';

/**
 * The events that are switched on for one user right now (AUT-2214, AUT-3502): a personal choice, also "everything
 * off", wins; without one the default of the employee's role applies, and without a default the stored events.
 * The settings page, the team overview and the push sender all decide with this function.
 */
export function effectivePushEvents(
  preference:
    | { customized: boolean; enabled_events: NotificationEventType[] }
    | null
    | undefined,
  roleDefault: NotificationEventType[] | null | undefined,
): NotificationEventType[] {
  if (preference?.customized) return preference.enabled_events;
  return roleDefault ?? preference?.enabled_events ?? [];
}

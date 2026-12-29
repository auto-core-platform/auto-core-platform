import { Printer } from 'lucide-react'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from '@/features/actions/entity-action'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

export const TOTE_SLIP_MECHANIC_PARAM = 'mechanic'
export const TOTE_SLIP_TOTE_PARAM = 'tote'

/** Print route of the tote slip; mechanic and tote labels travel in the URL, else the slip reads them from the staged boxes. */
export function toteSlipHref(orderId: string, mechanicName: string | null | undefined, toteLabel: string): string {
  const params = new URLSearchParams()
  if (mechanicName) params.set(TOTE_SLIP_MECHANIC_PARAM, mechanicName)
  if (toteLabel) params.set(TOTE_SLIP_TOTE_PARAM, toteLabel)
  const path = APP_ROUTE_PATHS.workshopPickToteSlip.replace(':orderId', encodeURIComponent(orderId))
  const query = params.toString()
  return query ? `${path}?${query}` : path
}

/** How a tote is named on screen and on the slip. */
export function formatToteLabel(code: string, name: string): string {
  return `${code} - ${name}`
}

/** Sonner options of the success toast: one action that opens the slip. */
export function toteSlipToastOptions(label: string, navigate: (href: string) => void, href: string) {
  return { action: { label, onClick: () => navigate(href) } }
}

/** The print button of the tote slip page. */
export function createToteSlipPrintAction(label: string): EntityActionDefinition<{ orderId: string }, Record<string, never>> {
  return {
    id: ENTITY_ACTION_IDS.pickToteSlipPrint,
    kind: 'run',
    label,
    icon: Printer,
    isAllowed: () => true,
    isEnabled: () => true,
    run: () => window.print(),
  }
}

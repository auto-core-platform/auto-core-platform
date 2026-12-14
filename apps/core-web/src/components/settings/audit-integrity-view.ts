import { Shield, ShieldAlert, ShieldCheck, ShieldQuestion, type LucideIcon } from 'lucide-react'
import type { AuditIntegrity } from '@/api/audit-integrity'

export type AuditIntegrityViewState = 'error' | 'BROKEN' | 'OK' | 'loading'

export type AuditIntegrityView = {
  state: AuditIntegrityViewState
  Icon: LucideIcon
  iconClass: string
}

const VIEWS: Record<AuditIntegrityViewState, Omit<AuditIntegrityView, 'state'>> = {
  error: { Icon: ShieldQuestion, iconClass: 'text-muted-foreground' },
  BROKEN: { Icon: ShieldAlert, iconClass: '' },
  OK: { Icon: ShieldCheck, iconClass: 'text-success' },
  loading: { Icon: Shield, iconClass: 'text-muted-foreground' },
}

/** Only a stored OK or BROKEN result is shown as such; loading, unchecked and failed checks never look verified. */
export function auditIntegrityView(data: AuditIntegrity | undefined, isError: boolean): AuditIntegrityView {
  const state: AuditIntegrityViewState = isError
    ? 'error'
    : data?.status === 'BROKEN' || data?.status === 'OK'
      ? data.status
      : 'loading'
  return { state, ...VIEWS[state] }
}

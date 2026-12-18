import { Shield, ShieldAlert, ShieldCheck, ShieldQuestion, type LucideIcon } from 'lucide-react'
import type { AuditIntegrity } from '@/api/audit-integrity'

export type AuditIntegrityViewState = 'error' | 'BROKEN' | 'OK' | 'loading'

export type AuditIntegrityView = {
  state: AuditIntegrityViewState
  Icon: LucideIcon
}

const VIEWS: Record<AuditIntegrityViewState, Omit<AuditIntegrityView, 'state'>> = {
  error: { Icon: ShieldQuestion },
  BROKEN: { Icon: ShieldAlert },
  OK: { Icon: ShieldCheck },
  loading: { Icon: Shield },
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

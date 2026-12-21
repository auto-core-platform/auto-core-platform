import { Shield, ShieldAlert, ShieldCheck, ShieldQuestion, type LucideIcon } from 'lucide-react'
import type { AuditIntegrity } from '@/api/audit-integrity'

export type AuditIntegrityViewState = 'error' | 'BROKEN' | 'ANCHOR_MISMATCH' | 'OK' | 'loading'

export type AuditIntegrityView = {
  state: AuditIntegrityViewState
  Icon: LucideIcon
}

const VIEWS: Record<AuditIntegrityViewState, Omit<AuditIntegrityView, 'state'>> = {
  error: { Icon: ShieldQuestion },
  BROKEN: { Icon: ShieldAlert },
  ANCHOR_MISMATCH: { Icon: ShieldAlert },
  OK: { Icon: ShieldCheck },
  loading: { Icon: Shield },
}

/**
 * Only a stored OK or BROKEN result is shown as such; loading, unchecked and failed checks never look verified.
 * A chain that is consistent but deviates from its external anchor (AUT-2668) is a deviation too.
 */
export function auditIntegrityView(data: AuditIntegrity | undefined, isError: boolean): AuditIntegrityView {
  return { state: viewState(data, isError), ...VIEWS[viewState(data, isError)] }
}

function viewState(data: AuditIntegrity | undefined, isError: boolean): AuditIntegrityViewState {
  if (isError) return 'error'
  if (data?.status === 'BROKEN') return 'BROKEN'
  if (data?.status !== 'OK') return 'loading'
  return data.anchorStatus === 'MISMATCH' ? 'ANCHOR_MISMATCH' : 'OK'
}

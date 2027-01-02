import type { ReactNode } from 'react'
import {
  selectEffectiveCapabilities,
  useAuthSession,
  type EffectiveCapabilities,
} from '@/api/auth-session'

/**
 * Renders children only when the active legal entity has the capability.
 * A missing or loading session counts as unavailable (strict `=== true`).
 */
export function CapabilityGate({
  capability,
  fallback = null,
  loadingFallback = null,
  children,
}: {
  /** With a list, one of them is enough. */
  capability: keyof EffectiveCapabilities | readonly (keyof EffectiveCapabilities)[]
  fallback?: ReactNode
  loadingFallback?: ReactNode
  children: ReactNode
}) {
  const sessionQuery = useAuthSession()
  if (sessionQuery.isPending) return <>{loadingFallback}</>
  const capabilities = selectEffectiveCapabilities(sessionQuery.data)
  const names = typeof capability === 'string' ? [capability] : capability
  return names.some((name) => capabilities?.[name] === true) ? <>{children}</> : <>{fallback}</>
}

import type { ReactNode } from 'react'

/** Renders create actions only while the member holds the matching write permission (AUT-1959). */
export function IntakeWriteGate({ allowed, children }: { allowed: boolean; children: ReactNode }) {
  return allowed ? <>{children}</> : null
}

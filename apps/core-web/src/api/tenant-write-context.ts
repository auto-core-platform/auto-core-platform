import { getClientSessionGeneration } from '@/auth/client-session-reset'

/**
 * AUT-3220: the active tenant is stored per user on the server, so another tab or a platform lock can change it
 * while a page is open. Every request names the tenant this page shows; the API rejects it with 412
 * `TENANT_CONTEXT_MISMATCH` when the user works elsewhere by now, so nothing is saved in the wrong tenant and
 * (AUT-3221) no data of another tenant is shown.
 */
export const TENANT_CONTEXT_HEADER = 'X-ACP-Tenant-Id'
export const TENANT_CONTEXT_MISMATCH_CODE = 'TENANT_CONTEXT_MISMATCH'
/** A list request whose scope context no longer fits the session. */
const SCOPE_CONTEXT_MISMATCH_CODE = 'CONTEXT_MISMATCH'

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * `write`: a save was refused. `moved`: the user works in another tenant (refused read, realtime event, session).
 * `context`: the scope context is outdated, so the session has to be read again.
 */
export type TenantContextMismatch =
  | { kind: 'write' | 'moved'; activeTenantId: string | null }
  | { kind: 'context' }
type Listener = (mismatch: TenantContextMismatch) => void

let shownTenantId: string | null = null
const listeners = new Set<Listener>()

/** The shell sets the tenant its pages show; `null` while signed out. */
export function setShownTenantId(tenantId: string | null): void {
  shownTenantId = tenantId
}

function isWriteMethod(method: string | undefined): boolean {
  return !READ_METHODS.has((method ?? 'GET').toUpperCase())
}

/** Adds the shown tenant to a request; a missing tenant leaves the headers alone. */
export function applyTenantContextHeader(headers: Headers): void {
  if (shownTenantId) headers.set(TENANT_CONTEXT_HEADER, shownTenantId)
}

export function subscribeTenantContextMismatch(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function publish(mismatch: TenantContextMismatch): void {
  listeners.forEach((listener) => listener(mismatch))
}

/** The user's active tenant is `activeTenantId` now, as told by the server outside a refused request. */
export function reportTenantMoved(activeTenantId: string): void {
  publish({ kind: 'moved', activeTenantId })
}

/**
 * Reads a copy of a 412 body, so the caller can still read the response itself. An answer to a request of an earlier
 * session generation says nothing about the current tenant and is ignored.
 */
export async function reportIfTenantContextMismatch(
  response: Response,
  startedInGeneration: number,
  method: string | undefined,
): Promise<void> {
  if (response.status !== 412) return
  try {
    const body = (await response.clone().json()) as { code?: unknown; params?: { activeTenantId?: unknown } }
    if (startedInGeneration !== getClientSessionGeneration()) return
    if (body.code === SCOPE_CONTEXT_MISMATCH_CODE) return publish({ kind: 'context' })
    if (body.code !== TENANT_CONTEXT_MISMATCH_CODE) return
    const activeTenantId = typeof body.params?.activeTenantId === 'string' ? body.params.activeTenantId : null
    publish({ kind: isWriteMethod(method) ? 'write' : 'moved', activeTenantId })
  } catch {
    // Not JSON: not this error.
  }
}

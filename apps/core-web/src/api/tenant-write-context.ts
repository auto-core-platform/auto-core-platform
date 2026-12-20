import { getClientSessionGeneration } from '@/auth/client-session-reset'

/**
 * AUT-3220: the active tenant is stored per user on the server, so another tab or a platform lock can change it
 * while a form is open. Every write names the tenant this page shows; the API rejects it with 412
 * `TENANT_CONTEXT_MISMATCH` when the user works elsewhere by now, so nothing is saved in the wrong tenant.
 */
export const TENANT_CONTEXT_HEADER = 'X-ACP-Tenant-Id'
export const TENANT_CONTEXT_MISMATCH_CODE = 'TENANT_CONTEXT_MISMATCH'

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export type TenantContextMismatch = { activeTenantId: string | null }
type Listener = (mismatch: TenantContextMismatch) => void

let shownTenantId: string | null = null
const listeners = new Set<Listener>()

/** The shell sets the tenant its pages show; `null` while signed out. */
export function setShownTenantId(tenantId: string | null): void {
  shownTenantId = tenantId
}

export function isWriteMethod(method: string | undefined): boolean {
  return !READ_METHODS.has((method ?? 'GET').toUpperCase())
}

/** Adds the shown tenant to a write; reads and a missing tenant leave the headers alone. */
export function applyTenantContextHeader(headers: Headers, method: string | undefined): void {
  if (shownTenantId && isWriteMethod(method)) headers.set(TENANT_CONTEXT_HEADER, shownTenantId)
}

export function subscribeTenantContextMismatch(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Reads a copy of a 412 body, so the caller can still read the response itself. An answer to a request of an earlier
 * session generation says nothing about the current tenant and is ignored.
 */
export async function reportIfTenantContextMismatch(response: Response, startedInGeneration: number): Promise<void> {
  if (response.status !== 412) return
  try {
    const body = (await response.clone().json()) as { code?: unknown; params?: { activeTenantId?: unknown } }
    if (startedInGeneration !== getClientSessionGeneration()) return
    if (body.code !== TENANT_CONTEXT_MISMATCH_CODE) return
    const activeTenantId = typeof body.params?.activeTenantId === 'string' ? body.params.activeTenantId : null
    listeners.forEach((listener) => listener({ activeTenantId }))
  } catch {
    // Not JSON: not this error.
  }
}

import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

import {
  applyTenantContextHeader,
  reportIfTenantContextMismatch,
  setShownTenantId,
  subscribeTenantContextMismatch,
  TENANT_CONTEXT_HEADER,
} from './tenant-write-context'
import { TenantContextMismatchDialog } from '@/components/shell/TenantContextMismatchDialog'
import { ensureNamespaceLoaded } from '@/lib/i18n'

afterEach(() => setShownTenantId(null))

describe('tenant write context (AUT-3220)', () => {
  it.each(['POST', 'PATCH', 'PUT', 'DELETE'])('names the shown tenant on %s', (method) => {
    setShownTenantId('tenant-b')
    const headers = new Headers()
    applyTenantContextHeader(headers, method)
    expect(headers.get(TENANT_CONTEXT_HEADER)).toBe('tenant-b')
  })

  it('leaves reads and a missing tenant alone', () => {
    setShownTenantId('tenant-b')
    const read = new Headers()
    applyTenantContextHeader(read, undefined)
    applyTenantContextHeader(read, 'GET')
    expect(read.has(TENANT_CONTEXT_HEADER)).toBe(false)
    setShownTenantId(null)
    const write = new Headers()
    applyTenantContextHeader(write, 'POST')
    expect(write.has(TENANT_CONTEXT_HEADER)).toBe(false)
  })

  it('reports a 412 TENANT_CONTEXT_MISMATCH with the active tenant and ignores other answers', async () => {
    const listener = vi.fn()
    const unsubscribe = subscribeTenantContextMismatch(listener)
    const answer = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
    await reportIfTenantContextMismatch(answer(412, { code: 'CONTEXT_MISMATCH' }), 0)
    await reportIfTenantContextMismatch(answer(409, { code: 'TENANT_CONTEXT_MISMATCH' }), 0)
    expect(listener).not.toHaveBeenCalled()
    await reportIfTenantContextMismatch(answer(412, { code: 'TENANT_CONTEXT_MISMATCH', params: { activeTenantId: 'tenant-a' } }), 0)
    expect(listener).toHaveBeenCalledWith({ activeTenantId: 'tenant-a' })
    unsubscribe()
  })
})

describe('TenantContextMismatchDialog', () => {
  const memberships = [
    { tenantId: 'tenant-a', tenantName: 'Autohaus A', tenantSlug: 'a', role: 'OWNER', isActive: true },
    { tenantId: 'tenant-b', tenantName: 'Autohaus B', tenantSlug: 'b', role: 'OWNER', isActive: true },
  ] as const

  it('names the active tenant, offers the way back and restores the shown tenant', async () => {
    const restore = vi.fn().mockResolvedValue(undefined)
    await ensureNamespaceLoaded('nav')
    render(
      <TenantContextMismatchDialog
        shownTenant={{ id: 'tenant-b', name: 'Autohaus B' }}
        memberships={memberships}
        restoreShownTenant={restore}
      />,
    )
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await reportIfTenantContextMismatch(
      new Response(JSON.stringify({ code: 'TENANT_CONTEXT_MISMATCH', params: { activeTenantId: 'tenant-a' } }), {
        status: 412,
        headers: { 'Content-Type': 'application/json' },
      }),
      0,
    )
    expect(await screen.findByText(/Sie arbeiten inzwischen in Autohaus A\. Nichts wurde gespeichert/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Zurück zu Autohaus B' }))
    expect(restore).toHaveBeenCalledTimes(1)
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import {
  applyTenantContextHeader,
  reportIfTenantContextMismatch,
  reportTenantMoved,
  setShownTenantId,
  subscribeTenantContextMismatch,
  TENANT_CONTEXT_HEADER,
} from './tenant-write-context'
import { keepShownTenant, type AuthSession } from './auth-session'
import { TenantContextMismatchDialog } from '@/components/shell/TenantContextMismatchDialog'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { getClientSessionGeneration } from '@/auth/client-session-reset'
import { hasUnsavedInput, registerUnsavedGuard } from '@/lib/unsaved-input'

afterEach(() => setShownTenantId(null))

const mismatch = { code: 'TENANT_CONTEXT_MISMATCH', params: { activeTenantId: 'tenant-a' } }
const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('tenant write context (AUT-3220)', () => {
  it('names the shown tenant on every request, and nothing without one', () => {
    setShownTenantId('tenant-b')
    const headers = new Headers()
    applyTenantContextHeader(headers)
    expect(headers.get(TENANT_CONTEXT_HEADER)).toBe('tenant-b')
    setShownTenantId(null)
    const signedOut = new Headers()
    applyTenantContextHeader(signedOut)
    expect(signedOut.has(TENANT_CONTEXT_HEADER)).toBe(false)
  })

  it('tells a refused write from a refused read and from an outdated scope context (AUT-3221)', async () => {
    const listener = vi.fn()
    const unsubscribe = subscribeTenantContextMismatch(listener)
    await reportIfTenantContextMismatch(answer(409, mismatch), 0, 'POST')
    expect(listener).not.toHaveBeenCalled()
    await reportIfTenantContextMismatch(answer(412, mismatch), 0, 'POST')
    await reportIfTenantContextMismatch(answer(412, mismatch), 0, undefined)
    await reportIfTenantContextMismatch(answer(412, { code: 'CONTEXT_MISMATCH' }), 0, 'GET')
    expect(listener.mock.calls).toEqual([
      [{ kind: 'write', activeTenantId: 'tenant-a' }],
      [{ kind: 'moved', activeTenantId: 'tenant-a' }],
      [{ kind: 'context' }],
    ])
    unsubscribe()
  })
})

describe('keepShownTenant (AUT-3221)', () => {
  const session = (tenantId: string) => ({ activeTenant: { id: tenantId, name: tenantId, slug: tenantId } }) as AuthSession

  it('keeps the shown session and reports the new tenant when a refetch names another tenant', () => {
    const listener = vi.fn()
    const unsubscribe = subscribeTenantContextMismatch(listener)
    const shown = session('tenant-b')
    expect(keepShownTenant(shown, session('tenant-a'))).toBe(shown)
    expect(listener).toHaveBeenCalledWith({ kind: 'moved', activeTenantId: 'tenant-a' })
    unsubscribe()
  })

  it('takes the first session and a refetch of the same tenant', () => {
    const next = session('tenant-b')
    expect(keepShownTenant(undefined, next)).toBe(next)
    expect(keepShownTenant(session('tenant-b'), next)).toBe(next)
  })
})

describe('TenantContextMismatchDialog', () => {
  const memberships = [
    { tenantId: 'tenant-a', tenantName: 'Autohaus A', tenantSlug: 'a', role: 'OWNER', isActive: true },
    { tenantId: 'tenant-b', tenantName: 'Autohaus B', tenantSlug: 'b', role: 'OWNER', isActive: true },
  ] as const

  async function renderDialog(restore = vi.fn().mockResolvedValue(undefined)) {
    await ensureNamespaceLoaded('nav')
    const queryClient = new QueryClient()
    const clear = vi.spyOn(queryClient, 'clear')
    render(
      <QueryClientProvider client={queryClient}>
        <form>
          <input aria-label="Name" />
        </form>
        <input aria-label="Suche" data-list-filter />
        <input aria-label="Fahrgestellnummer" />
        <TenantContextMismatchDialog
          shownTenant={{ id: 'tenant-b', name: 'Autohaus B' }}
          shownSiteId="site-1"
          memberships={memberships}
          restoreShownTenant={restore}
        />
      </QueryClientProvider>,
    )
    return { clear, restore }
  }

  const refuse = (method: string) => act(() => reportIfTenantContextMismatch(answer(412, mismatch), getClientSessionGeneration(), method))

  it('names the active tenant, offers the way back and restores the shown tenant', async () => {
    const { restore } = await renderDialog()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await refuse('POST')
    expect(await screen.findByText(/Sie arbeiten inzwischen in Autohaus A\. Nichts wurde gespeichert/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Zurück zu Autohaus B' }))
    expect(restore).toHaveBeenCalledTimes(1)
  })

  it('WHEN the tenant moved and nothing was typed THEN the client session is reset without a notice (AUT-3221)', async () => {
    const { clear } = await renderDialog()
    fireEvent.input(screen.getByLabelText('Suche'), { target: { value: 'Golf' } })
    await refuse('GET')
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('WHEN the tenant moved and input was typed THEN a notice that cannot be closed asks first (AUT-3221)', async () => {
    const { clear } = await renderDialog()
    fireEvent.input(screen.getByLabelText('Name'), { target: { value: 'Petra' } })
    await refuse('GET')
    const notice = await screen.findByRole('alertdialog', { name: 'Autohaus gewechselt' })
    fireEvent.keyDown(notice, { key: 'Escape' })
    expect(screen.queryByRole('button', { name: 'Schließen' })).toBeNull()
    expect(screen.getByRole('alertdialog')).toBeTruthy()
    expect(clear).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Autohaus A laden' }))
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(1))
  })

  it('WHEN the notice is open and the typed field leaves the page THEN a later report still asks and resets nothing (AUT-3221)', async () => {
    const { clear } = await renderDialog()
    // Not rendered by React, so it can leave the page on its own.
    const field = document.body.appendChild(document.createElement('input'))
    fireEvent.input(field, { target: { value: 'WVWZZZ' } })
    await refuse('GET')
    await screen.findByRole('alertdialog', { name: 'Autohaus gewechselt' })
    field.remove()
    await refuse('GET')
    expect(screen.getByRole('alertdialog', { name: 'Autohaus gewechselt' })).toBeTruthy()
    expect(clear).not.toHaveBeenCalled()
  })

  it('WHEN a field outside a form holds input THEN the notice asks first (AUT-3221)', async () => {
    const { clear } = await renderDialog()
    fireEvent.input(screen.getByLabelText('Fahrgestellnummer'), { target: { value: 'WVWZZZ' } })
    await refuse('GET')
    expect(await screen.findByRole('alertdialog', { name: 'Autohaus gewechselt' })).toBeTruthy()
    expect(clear).not.toHaveBeenCalled()
  })

  it('WHEN a page guard holds unsaved input no field shows THEN the notice asks first until it is released (AUT-3221)', async () => {
    const release = registerUnsavedGuard(() => true)
    const { clear } = await renderDialog()
    await refuse('GET')
    expect(await screen.findByRole('alertdialog', { name: 'Autohaus gewechselt' })).toBeTruthy()
    expect(clear).not.toHaveBeenCalled()
    release()
    expect(hasUnsavedInput()).toBe(false)
  })

  it('WHEN the shown tenant is reported as active (own tab, way back) THEN nothing happens (AUT-3221)', async () => {
    const { clear } = await renderDialog()
    act(() => reportTenantMoved('tenant-b'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(clear).not.toHaveBeenCalled()
  })
})

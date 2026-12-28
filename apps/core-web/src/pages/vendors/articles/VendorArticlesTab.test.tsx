import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import * as inventoryApi from '@/api/inventory'
import type { VendorArticle } from '@/api/types'
import * as articleApi from '@/api/vendor-articles'
import { vendorArticlePaletteActions } from '@/features/actions/vendor-article-actions'
import { changeUiLanguage } from '@/lib/i18n'
import { VendorArticlesTab } from './VendorArticlesTab'

const accessRole = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'TECH' | 'ACCOUNTING' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(accessRole.role) }))
vi.mock('@/api/inventory')
vi.mock('@/api/vendor-articles')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const article: VendorArticle = {
  id: 'link-1',
  tenant_id: 't',
  vendor_id: 'vendor-1',
  catalog_item_id: 'part-1',
  vendor_article_no: '',
  last_cost: '12.5',
  last_cost_at: '2020-03-04T10:00:00.000Z',
  catalog_item: { id: 'part-1', sku: 'PAD-1', name: 'Bremsbelag' },
}

describe('VendorArticlesTab (AUT-3712)', () => {
  const create = vi.fn()
  const update = vi.fn()
  const remove = vi.fn()

  beforeEach(async () => {
    accessRole.role = 'ADMIN'
    await changeUiLanguage('de')
    create.mockResolvedValue(undefined)
    update.mockResolvedValue(undefined)
    vi.mocked(inventoryApi.useInventory).mockReturnValue({
      data: { data: [{ id: 'part-2', name: 'Ölfilter', sku: 'OF-2' }] },
      isFetching: false,
    } as never)
    vi.mocked(articleApi.useVendorArticleMutations).mockReturnValue({
      create: { mutateAsync: create, isPending: false },
      update: { mutateAsync: update, isPending: false },
      remove: { mutate: remove },
    } as never)
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  const show = (articles: VendorArticle[] = [article], url = '/vendors/vendor-1?tab=articles') =>
    render(
      <MemoryRouter initialEntries={[url]}>
        <VendorArticlesTab vendorId='vendor-1' articles={articles} isLoading={false} />
      </MemoryRouter>,
    )
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

  it('WHEN a receipt created the link THEN it shows the last price with its date', () => {
    show()

    expect(screen.getByRole('row', { name: /Bremsbelag/ }).textContent).toMatch(/12,50.*04\.03\.2020/)
  })

  it('WHEN nothing is assigned THEN the tab names both ways', () => {
    show([])

    expect(screen.getAllByRole('row').map((row) => row.textContent)[1]).toBe('Noch leer. Wareneingang buchen oder Artikel zuordnen.')
  })

  it('WHEN a part, number and "12,50" are entered THEN the article is assigned', async () => {
    show([])
    click('Artikel zuordnen')
    const save = screen.getByRole('button', { name: 'Speichern' })
    expect(save.hasAttribute('disabled')).toBe(true)
    expect(screen.getByTestId('disabled-reason').textContent).toBe('Teil auswählen')

    type('Teil', 'filter')
    fireEvent.click(screen.getByRole('button', { name: /Ölfilter/ }))
    type('Lieferanten-Artikelnr.', ' OF-77 ')
    type('EK netto', '12,50')
    fireEvent.click(save)

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({ catalogItemId: 'part-2', vendorArticleNo: 'OF-77', lastCost: 12.5 }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('WHEN the price is no number THEN saving is blocked with the reason', () => {
    show()
    click('Bremsbelag ändern')
    type('EK netto', 'zwölf')

    expect(screen.getByRole('button', { name: 'Speichern' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByTestId('disabled-reason').textContent).toBe('EK ungültig, z. B. 12,50')
  })

  it('WHEN an article is changed THEN number and price are sent', async () => {
    show()
    click('Bremsbelag ändern')
    type('Lieferanten-Artikelnr.', 'BP-1')
    type('EK netto', '')
    click('Speichern')

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({ id: 'link-1', body: { vendorArticleNo: 'BP-1', lastCost: null } }),
    )
  })

  it('WHEN removal is confirmed THEN the link is removed', () => {
    show()
    click('Bremsbelag entfernen')
    expect(remove).not.toHaveBeenCalled()
    click('Entfernen')

    expect(remove).toHaveBeenCalledWith('link-1', expect.anything())
  })

  it('WHEN opened from Cmd+K THEN the assign dialog is open and rows are offered', () => {
    show([article], '/vendors/vendor-1?tab=articles&add=article')

    expect(screen.getByRole('dialog').textContent).toContain('Artikel zuordnen')
    expect(vendorArticlePaletteActions('vendor-1').map((action) => (action.children as { label: string }[])[0].label)).toEqual([
      'Bremsbelag',
      'Bremsbelag',
    ])
  })

  it.each(['TECH', 'ACCOUNTING'] as const)('WHEN the role is %s THEN there is no assign, change or remove', (role) => {
    accessRole.role = role
    show()

    expect(screen.queryByRole('button')).toBeNull()
  })

  it('WHEN the UI is English THEN the tab is translated', async () => {
    await changeUiLanguage('en')
    show([])

    expect(screen.getByRole('button').textContent).toBe('Assign article')
    expect(screen.getAllByRole('row').map((row) => row.textContent)[1]).toBe('Empty. Book a goods receipt or assign an article.')
  })
})

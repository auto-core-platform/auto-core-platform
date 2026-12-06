import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BrandCombobox } from './BrandCombobox'
import { changeUiLanguage, ensureNamespaceLoaded } from '@/lib/i18n'
import { stripLazyNamespacesForTest } from '@/test/lazy-namespace-test-helpers'

const useBrandsMock = vi.hoisted(() => vi.fn())
vi.mock('@/api/brands', () => ({ useBrands: useBrandsMock }))

describe('BrandCombobox (settings namespace not preloaded by the route)', () => {
  beforeEach(() => {
    stripLazyNamespacesForTest()
    useBrandsMock.mockReturnValue({ data: [], isLoading: false })
  })

  afterEach(async () => {
    cleanup()
    await changeUiLanguage('de')
    await ensureNamespaceLoaded('settings')
  })

  it('shows the German placeholder, search and empty state instead of raw keys', async () => {
    render(<BrandCombobox onChange={vi.fn()} />)

    const trigger = (await screen.findByText('Marke wählen…')).closest('button') as HTMLElement
    fireEvent.click(trigger)

    await screen.findByPlaceholderText('Marke suchen…')
    expect(await screen.findByText('Keine Marke gefunden.')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/brands\.combobox/)
  })

  it('shows the English copy', async () => {
    await changeUiLanguage('en')
    stripLazyNamespacesForTest()
    render(<BrandCombobox onChange={vi.fn()} />)

    await screen.findByText('Select brand...')
    expect(document.body.textContent).not.toMatch(/brands\.combobox/)
  })

  it('shows the loading text while brands load', async () => {
    useBrandsMock.mockReturnValue({ data: undefined, isLoading: true })
    render(<BrandCombobox onChange={vi.fn()} />)

    await screen.findByText('Laden…')
  })
})

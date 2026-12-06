import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BrandCombobox } from './BrandCombobox'
import { changeUiLanguage, ensureNamespaceLoaded } from '@/lib/i18n'
import deSettings from '../../../../locales/de/settings.json'
import enSettings from '../../../../locales/en/settings.json'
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

  it.each([
    { language: 'de', copy: deSettings.brands.combobox },
    { language: 'en', copy: enSettings.brands.combobox },
  ] as const)('shows the $language placeholder, search and empty state instead of raw keys', async ({ language, copy }) => {
    await changeUiLanguage(language)
    stripLazyNamespacesForTest()
    render(<BrandCombobox onChange={vi.fn()} />)

    const trigger = (await screen.findByText(copy.placeholder)).closest('button') as HTMLElement
    fireEvent.click(trigger)

    await screen.findByPlaceholderText(copy.search)
    expect(await screen.findByText(copy.empty)).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/brands\.combobox/)
  })

  it('shows the loading text while brands load', async () => {
    useBrandsMock.mockReturnValue({ data: undefined, isLoading: true })
    render(<BrandCombobox onChange={vi.fn()} />)

    await screen.findByText('Laden…')
  })
})

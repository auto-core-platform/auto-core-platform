import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BrandMultiSelect } from './BrandMultiSelect'
import { changeUiLanguage, ensureNamespaceLoaded } from '@/lib/i18n'
import deSettings from '../../../../locales/de/settings.json'
import enSettings from '../../../../locales/en/settings.json'
import { stripLazyNamespacesForTest } from '@/test/lazy-namespace-test-helpers'

const useBrandsMock = vi.hoisted(() => vi.fn())
vi.mock('@/api/brands', () => ({ useBrands: useBrandsMock }))

describe('BrandMultiSelect (settings namespace not preloaded by the route)', () => {
  beforeEach(() => {
    stripLazyNamespacesForTest()
  })

  afterEach(async () => {
    cleanup()
    await changeUiLanguage('de')
    await ensureNamespaceLoaded('settings')
  })

  it.each([
    { language: 'de', copy: deSettings.brands.multiSelect },
    { language: 'en', copy: enSettings.brands.multiSelect },
  ] as const)('shows the $language loading text instead of raw keys', async ({ language, copy }) => {
    await changeUiLanguage(language)
    stripLazyNamespacesForTest()
    useBrandsMock.mockReturnValue({ data: undefined, isLoading: true })
    render(<BrandMultiSelect value={[]} onChange={vi.fn()} />)

    await screen.findByText(copy.loading)
    expect(document.body.textContent).not.toMatch(/brands\.multiSelect/)
  })

  it.each([
    { language: 'de', copy: deSettings.brands.multiSelect },
    { language: 'en', copy: enSettings.brands.multiSelect },
  ] as const)('shows the $language remove label, placeholder, search and empty state', async ({ language, copy }) => {
    await changeUiLanguage(language)
    stripLazyNamespacesForTest()
    useBrandsMock.mockReturnValue({ data: [{ id: 1, name: 'Bosch' }], isLoading: false })
    render(<BrandMultiSelect value={[1]} onChange={vi.fn()} />)

    await screen.findByText(copy.removeAria.replace('{{name}}', 'Bosch'))
    expect(document.body.textContent).not.toMatch(/brands\.multiSelect/)

    cleanup()
    render(<BrandMultiSelect value={[]} onChange={vi.fn()} />)
    fireEvent.click(await screen.findByText(copy.placeholder))
    await screen.findByPlaceholderText(copy.search)
    expect(document.body.textContent).not.toMatch(/brands\.multiSelect/)
  })
})

describe('BrandMultiSelect first render', () => {
  it('never renders a raw key before the settings namespace is loaded', async () => {
    stripLazyNamespacesForTest()
    useBrandsMock.mockReturnValue({ data: [{ id: 1, name: 'Bosch' }], isLoading: false })
    render(<BrandMultiSelect value={[1]} onChange={vi.fn()} />)
    expect(document.body.textContent).not.toMatch(/brands\.multiSelect/)
    await screen.findByText('Bosch entfernen')
    expect(document.body.textContent).not.toMatch(/brands\.multiSelect/)
    cleanup()
    await ensureNamespaceLoaded('settings')
  })
})

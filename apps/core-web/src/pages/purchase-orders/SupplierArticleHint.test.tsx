import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as vendorApi from '@/api/vendors'
import { changeUiLanguage } from '@/lib/i18n'
import { SupplierArticleHint } from './SupplierArticleHint'

vi.mock('@/api/vendors')

describe('SupplierArticleHint (AUT-3712)', () => {
  const show = (data: unknown[]) => {
    vi.mocked(vendorApi.useVendorArticles).mockReturnValue({ data } as never)
    return render(<SupplierArticleHint vendorId='vendor-1' catalogItemId='part-1' />)
  }

  beforeEach(() => changeUiLanguage('de'))
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('WHEN a new order line has a linked part THEN number, last price and date are suggested', () => {
    show([{ id: 'a', vendor_article_no: 'BP-1', last_cost: '12.5', last_cost_at: '2020-03-04T10:00:00.000Z' }])

    expect(screen.getByRole('status').textContent).toMatch(/Lieferanten-Nr\. BP-1 · Letzter EK .*12,50.* · 04\.03\.2020/)
    expect(vendorApi.useVendorArticles).toHaveBeenCalledWith('vendor-1', 'part-1')
  })

  it('WHEN the part has no link THEN nothing is shown', () => {
    show([])

    expect(screen.queryByRole('status')).toBeNull()
  })
})

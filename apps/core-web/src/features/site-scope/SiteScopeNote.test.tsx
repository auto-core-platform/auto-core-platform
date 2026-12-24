import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { registerGermanUiForTests } from '@/test/german-ui'
import { ListSiteScopeNote, SiteScopeNote } from './SiteScopeNote'
import { siteReachOfHref } from './site-reach'

registerGermanUiForTests()

const mocks = vi.hoisted(() => ({
  tenantSites: undefined as unknown[] | undefined,
  ownSites: undefined as unknown[] | undefined,
  role: 'ADMIN' as 'ADMIN' | 'SALES',
}))

vi.mock('@/api/sites', () => ({
  useSiteDirectory: () => ({ data: mocks.tenantSites }),
  useMySites: (enabled: boolean) => ({ data: enabled ? mocks.ownSites : undefined }),
}))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role) }))

const sites = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `site-${index}` }))

function note(href: string) {
  render(<SiteScopeNote href={href} />)
  return screen.queryByTestId('site-scope-note')?.textContent ?? null
}

beforeEach(() => {
  mocks.tenantSites = sites(2)
  mocks.ownSites = sites(2)
  mocks.role = 'ADMIN'
})
afterEach(cleanup)

describe('siteReachOfHref (AUT-2866)', () => {
  it.each(['/purchase-bills?filter_due=overdue', '/customers', '/vendors', '/vehicles', '/vehicles/pickerl-due?filter_window=30', '/hr/leave', '/finance/payables?filter_due=pay_week', '/finance/bank-reconciliation'])(
    '%s reads the whole tenant',
    (href) => expect(siteReachOfHref(href, false)).toBe('tenant'),
  )

  it.each(['/workshop/orders', '/purchase-orders', '/sales-orders', '/inventory', '/vehicles/gewaehrleistung-due?days=30'])(
    '%s is not marked',
    (href) => expect(siteReachOfHref(href, true)).toBeNull(),
  )

  it.each(['/finance/receivables', '/finance/receivables?overdueOnly=true'])('%s reads every site of the user', (href) =>
    expect(siteReachOfHref(href, true)).toBe('own-sites'),
  )

  it('reads invoices tenant-wide only with invoice.read.all_sites, and stock vehicles per own sites', () => {
    expect(siteReachOfHref('/sales/invoices?filter_status=OVERDUE', true)).toBe('tenant')
    expect(siteReachOfHref('/sales/invoices?filter_status=OVERDUE', false)).toBe('own-sites')
    expect(siteReachOfHref('/vehicles?kind=stock', true)).toBe('own-sites')
  })
})

describe('SiteScopeNote (AUT-2866)', () => {
  it('WHEN the tenant has two sites THEN a tenant-wide card says "Alle Standorte"', () => {
    expect(note('/purchase-bills')).toBe('Alle Standorte')
  })

  it('WHEN the tenant has one site THEN nothing is added', () => {
    mocks.tenantSites = sites(1)
    expect(note('/purchase-bills')).toBeNull()
  })

  it('WHEN the site list is not loaded THEN nothing is claimed', () => {
    mocks.tenantSites = undefined
    expect(note('/purchase-bills')).toBeNull()
  })

  it('WHEN a card follows the active site THEN nothing is added', () => {
    expect(note('/workshop/orders')).toBeNull()
  })

  it('WHEN invoices are limited to some of the tenant sites THEN the card says "Meine Standorte"', () => {
    mocks.role = 'SALES'
    mocks.tenantSites = sites(3)
    expect(note('/sales/invoices')).toBe('Meine Standorte')
  })

  it('WHEN that user has every tenant site THEN the card says "Alle Standorte"', () => {
    mocks.role = 'SALES'
    expect(note('/sales/invoices')).toBe('Alle Standorte')
  })

  it('WHEN that user has one site THEN the invoices are that site and nothing is added', () => {
    mocks.role = 'SALES'
    mocks.ownSites = sites(1)
    expect(note('/sales/invoices')).toBeNull()
  })

  it.each(['/finance/receivables?overdueOnly=true', '/finance/payables?filter_due=pay_week', '/finance/bank-reconciliation'])(
    'WHEN a finance card links to %s and the user has every site THEN it says "Alle Standorte" (AUT-2857)',
    (href) => expect(note(href)).toBe('Alle Standorte'),
  )

  it('WHEN the user has some of the sites THEN the open items say "Meine Standorte"', () => {
    mocks.tenantSites = sites(3)
    expect(note('/finance/receivables')).toBe('Meine Standorte')
  })

  it('WHEN the target list is open THEN it carries the same note as its card', () => {
    render(
      <MemoryRouter initialEntries={['/vehicles/pickerl-due?filter_window=30']}>
        <ListSiteScopeNote />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('site-scope-note')).toHaveTextContent('Alle Standorte')
  })
})

import { beforeAll, describe, expect, it } from 'vitest'

import { accessForRole } from '@/access/test-access'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { filterQuickActionSections } from './global-search-quick-actions'
import { getGlobalSearchQuickActionSections } from './global-search-quick-actions-data'

const found = (role: 'SALES' | 'ACCOUNTING') =>
  filterQuickActionSections(getGlobalSearchQuickActionSections(null, accessForRole(role)), 'angebot').flatMap((section) =>
    section.items.map((item) => item.href),
  )

describe('Cmd+K "Angebot" (AUT-3370)', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('de')
    await ensureNamespaceLoaded('nav')
  })

  it('WHEN a seller searches "Angebot" THEN the new quote is offered', () => {
    expect(found('SALES')).toContain('/sales-orders/new?quote=1')
  })

  it('WHEN the role cannot create orders THEN no quote is offered', () => {
    expect(found('ACCOUNTING')).not.toContain('/sales-orders/new?quote=1')
  })
})

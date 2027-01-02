import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage, ensureNamespaceLoaded } from '@/lib/i18n'
import { toAccess } from '@/access/access'
import { accessForRole, accessWith } from '@/access/test-access'
import { getNavigationSection, getPaletteSections, getSettingsSection } from './global-search-navigation'
import { filterQuickActionSections } from './global-search-quick-actions'
import { buildNewEstimateHref } from '@/features/workshop/new-estimate-prefill'
import { getGlobalSearchQuickActionSections } from './global-search-quick-actions-data'

type Role = Parameters<typeof accessForRole>[0]
const context = (role: Role, platformRole: string | null = null) => ({
  access: accessForRole(role),
  platformRole,
  tenantRole: role,
})
const hrefs = (section: { items: { href: string }[] }) => section.items.map((item) => item.href)

describe('global search navigation targets', () => {
  beforeAll(() => ensureNamespaceLoaded('settings'))
  afterEach(() => vi.unstubAllEnvs())

  it.each([true, false, null])('matches Pickerl navigation to the capability %s', (enabled) => {
    const capabilities = enabled === null ? null : { nova: true, pickerl57a: enabled, huAu: false, kaufvertragAt: true, willhabenExport: true }
    const links = hrefs(getNavigationSection({ ...context('ADMIN'), capabilities }))
    expect(links.includes('/vehicles/pickerl-due')).toBe(enabled === true)
  })

  it('offers the sidebar entries with the sidebar role filter', () => {
    const admin = hrefs(getNavigationSection(context('ADMIN')))
    const sales = hrefs(getNavigationSection(context('SALES')))
    const tech = hrefs(getNavigationSection(context('TECH')))

    expect(admin).toContain('/finance/credit-notes')
    expect(admin).toContain('/hr/employees')
    expect(sales).toContain('/finance/credit-notes')
    expect(tech).not.toContain('/finance/credit-notes')
    expect(tech).not.toContain('/hr/employees')
    expect(tech).toContain('/dashboard')
  })

  it('shows platform tenants to the super admin only', () => {
    expect(hrefs(getNavigationSection(context('ADMIN')))).not.toContain('/platform/tenants')
    expect(hrefs(getNavigationSection(context('ADMIN', 'SUPER_ADMIN')))).toContain('/platform/tenants')
  })

  it('labels each entry with its sidebar module and group', () => {
    const dashboard = getNavigationSection(context('SALES')).items.find((item) => item.href === '/dashboard')

    expect(dashboard).toMatchObject({ label: 'Dashboard', description: 'Übersicht' })
  })

  it('labels the agent supervision entry like the sidebar and page heading (AUT-1247)', () => {
    vi.stubEnv('VITE_FEATURE_AGENT_SUPERVISION', 'true')
    const entry = getNavigationSection(context('ADMIN')).items.find((item) => item.href === '/agent/supervision')

    expect(entry?.label).toBe('Agentenüberwachung')
  })

  it('finds the parts price groups by their German and English words (AUT-4354)', async () => {
    const entry = () =>
      getSettingsSection(context('ADMIN'), getNavigationSection(context('ADMIN'))).items.find(
        (item) => item.href === '/settings/margin-rules#parts-price-groups',
      )

    expect(entry()).toMatchObject({ label: 'Teilepreisgruppen', keywords: expect.stringContaining('Preisgruppe') })
    await changeUiLanguage('en')
    expect(entry()?.keywords).toContain('price group')
    await changeUiLanguage('de')
  })

  it.each(['Garantie', 'Kulanz'])('finds the warranty claim list under %s, but not for mechanics (AUT-4231)', (word) => {
    const found = (role: Role) => filterQuickActionSections([getNavigationSection(context(role))], word).flatMap(hrefs)

    expect(found('SALES')).toContain('/workshop/warranty-claims')
    expect(found('TECH')).not.toContain('/workshop/warranty-claims')
  })

  it.each(['Stichtag', 'Bestandswert', 'Jahresabschluss'])('finds the stock value report by the word %s (AUT-3146)', (word) => {
    const found = filterQuickActionSections([getNavigationSection(context('ACCOUNTING'))], word).flatMap(hrefs)

    expect(found).toContain('/inventory-value')
  })

  it('keeps the stocktake search word for the stocktakes page only (AUT-2132)', () => {
    const found = filterQuickActionSections([getNavigationSection(context('ADMIN'))], 'Inventur').flatMap(hrefs)

    expect(found).toEqual(['/inventory-counts'])
  })

  it('deep links settings tabs and hides the admin-only ones from other roles', () => {
    const admin = hrefs(getSettingsSection(context('ADMIN'), getNavigationSection(context('ADMIN'))))
    const sales = hrefs(getSettingsSection(context('SALES'), getNavigationSection(context('SALES'))))
    const tech = hrefs(getSettingsSection(context('TECH'), getNavigationSection(context('TECH'))))

    expect(admin).toContain('/settings/team')
    expect(admin).toContain('/settings/sites')
    expect(admin).toContain('/settings/labor#price-groups')
    expect(admin).toContain('/settings/labor#operations')
    expect(tech).not.toContain('/settings/labor#operations')
    expect(sales).not.toContain('/settings/labor#price-groups')
    expect(admin).toContain('/settings/scanner')
    expect(admin).toContain('/settings/scanner#duplicate-writes')
    expect(sales).not.toContain('/settings/scanner#duplicate-writes')
    expect(sales).toContain('/settings/brands')
    expect(sales).not.toContain('/settings/team')
    expect(sales).not.toContain('/settings/api-keys')
    expect(sales).not.toContain('/settings/scanner')
  })

  it('hides the permission-gated settings tabs from roles without their read permission (AUT-2142)', () => {
    const gated = ['/settings/brands', '/settings/employees', '/settings/bays', '/settings/hours', '/settings/labor', '/settings/locations']
    for (const role of ['ACCOUNTING', 'TECH'] as const) {
      const links = hrefs(getSettingsSection(context(role), getNavigationSection(context(role))))
      for (const href of gated) expect(links).not.toContain(href)
    }
    const sales = hrefs(getSettingsSection(context('SALES'), getNavigationSection(context('SALES'))))
    for (const href of gated) expect(sales).toContain(href)
  })

  it('does not repeat the finance tab the sidebar already links', () => {
    const navigation = getNavigationSection(context('ADMIN'))

    expect(hrefs(navigation)).toContain('/settings/finance')
    expect(hrefs(getSettingsSection(context('ADMIN'), navigation))).not.toContain('/settings/finance')
  })

  it('labels settings tabs with the settings page wording', () => {
    const labels = getSettingsSection(context('ADMIN'), getNavigationSection(context('ADMIN'))).items.map(
      (item) => item.label,
    )

    expect(labels).toContain('Margenregeln')
  })

  it('links Buchhaltungsexport and Erlösgruppen from the finance navigation without repeating the settings tab (AUT-2599)', () => {
    const navigation = getNavigationSection(context('ADMIN'))

    expect(hrefs(navigation)).toEqual(
      expect.arrayContaining(['/settings/finance?subtab=accounting-export', '/settings/revenue-groups']),
    )
    expect(navigation.items.map((item) => item.label)).toEqual(
      expect.arrayContaining(['Buchhaltungsexport', 'Erlösgruppen']),
    )
    expect(hrefs(getSettingsSection(context('ADMIN'), navigation))).not.toContain('/settings/revenue-groups')
  })

  it('includes custom-fields settings tab only when customFieldsEnabled is true for ADMIN/OWNER', () => {
    const adminNav = getNavigationSection(context('ADMIN'))
    const salesNav = getNavigationSection(context('SALES'))

    expect(hrefs(getSettingsSection(context('ADMIN'), adminNav, false))).not.toContain(
      '/settings/custom-fields',
    )
    expect(hrefs(getSettingsSection(context('ADMIN'), adminNav, true))).toContain(
      '/settings/custom-fields',
    )
    expect(hrefs(getSettingsSection(context('SALES'), salesNav, true))).not.toContain(
      '/settings/custom-fields',
    )
  })

  it('offers online booking settings to admins always, advisors once on, never to mechanics', () => {
    const entry = '/settings/online-booking'
    const sectionFor = (role: NonNullable<Role>, enabled: boolean) =>
      hrefs(getSettingsSection(context(role), getNavigationSection(context(role)), false, enabled))

    expect(sectionFor('ADMIN', false)).toContain(entry)
    expect(sectionFor('OWNER', true)).toContain(entry)
    expect(sectionFor('SALES', false)).not.toContain(entry)
    expect(sectionFor('SALES', true)).toContain(entry)
    expect(sectionFor('TECH', true)).not.toContain(entry)
  })
})

describe('palette "Personal" entry (AUT-3019)', () => {
  it('opens the time clock for ACCOUNTING and the employee list for ADMIN', () => {
    const hrTargets = (role: 'ACCOUNTING' | 'ADMIN') =>
      getNavigationSection({ access: accessForRole(role), platformRole: null })
        .items.map((item) => item.href)
        .filter((href) => href?.startsWith('/hr'))

    expect(hrTargets('ACCOUNTING')).toEqual(['/hr/clock'])
    expect(hrTargets('ADMIN')).toEqual(['/hr/employees'])
  })
})

describe('palette create entries (shared with the phone Create button)', () => {
  const createHrefs = (role: NonNullable<Role>) =>
    getPaletteSections(context(role), '')
      .filter((section) => section.heading === getGlobalSearchQuickActionSections(null, accessForRole(role))[0].heading)
      .flatMap((section) => hrefs(section))

  it('offers work order and appointment creation to roles that may create them', () => {
    for (const role of ['OWNER', 'ADMIN', 'SALES'] as const) {
      expect(createHrefs(role)).toEqual(
        expect.arrayContaining(['/workshop/intake', '/workshop/planner?action=create', '/sales-orders/new']),
      )
    }
  })

  it.each([
    ['OWNER', true],
    ['SALES', true],
    ['ACCOUNTING', true],
    ['DEMO', false],
    ['TECH', false],
  ] as const)('offers "Eingangsrechnung anlegen" to %s: %s (AUT-1521, AUT-3257)', (role, offered) => {
    const items = getGlobalSearchQuickActionSections(null, accessForRole(role)).flatMap((section) => hrefs(section))
    expect(items.includes('/purchase-bills/new')).toBe(offered)
  })

  it.each([
    ['OWNER', true],
    ['ADMIN', true],
    ['SALES', true],
    ['ACCOUNTING', false],
    ['DEMO', false],
    ['TECH', false],
  ] as const)('offers "Lager auffüllen" to %s: %s (AUT-3142)', (role, offered) => {
    const items = getGlobalSearchQuickActionSections(null, accessForRole(role)).flatMap((section) => hrefs(section))
    expect(items.includes('/purchase-orders/shortages?tab=refill')).toBe(offered)
  })

  it('offers the free slot search to roles that may plan appointments and not to TECH (AUT-1906)', () => {
    const href = '/workshop/capacity?hours=3&action=find-slot'
    for (const role of ['OWNER', 'ADMIN', 'SALES'] as const) {
      expect(createHrefs(role)).toContain(href)
    }
    const techItems = getGlobalSearchQuickActionSections(null, accessForRole('TECH')).flatMap((section) => hrefs(section))
    expect(techItems).not.toContain(href)
  })

  it('WHEN the user types "Inventur" THEN the page Inventuren is offered for roles with stock.count.read (AUT-2132)', async () => {
    await ensureNamespaceLoaded('nav')
    const found = getPaletteSections(context('OWNER'), 'Inventur').flatMap((section) => hrefs(section))
    expect(found).toContain('/inventory-counts')
  })

  it.each([
    ['Neuer Kundenauftrag', '/sales-orders/new'],
    ['Auftrag anlegen', '/sales-orders/new'],
    ['neu Kundenauftrag', '/sales-orders/new'],
    ['Kundenauftrag erstellen', '/sales-orders/new'],
    ['Werkstattauftrag neu', '/workshop/intake'],
    ['neuer Kostenvoranschlag', buildNewEstimateHref({})],
    ['Termin erstellen', '/workshop/planner?action=create'],
    ['Reifensatz neu', '/workshop/tyre-storage?action=tyreSet.create'],
    ['Lagerartikel erfassen', '/inventory?action=inventoryItem.create'],
    ['Umlagerung anlegen', '/stock-transfers?action=stockTransfer.create'],
    ['Bestellung erstellen', '/purchase-orders/new'],
    ['Eingangsrechnung neu', '/purchase-bills/new'],
    ['Kunde anlegen', '/customers?action=customer.create'],
    ['neuer Kunde', '/customers?action=customer.create'],
    ['Fahrzeug anlegen', '/vehicles?action=vehicle.create'],
    ['neues Fahrzeug', '/vehicles?action=vehicle.create'],
  ])('WHEN the user types "%s" THEN the create action %s is offered (AUT-1637)', async (query, href) => {
    await ensureNamespaceLoaded('nav')
    const found = getPaletteSections(context('OWNER'), query).flatMap((section) => hrefs(section))
    expect(found).toContain(href)
  })

  it.each([
    ['Kunde anlegen', '/customers?action=customer.create'],
    ['Fahrzeug anlegen', '/vehicles?action=vehicle.create'],
    ['neuer Kunde', '/customers?action=customer.create'],
    ['Kunde erstellen', '/customers?action=customer.create'],
    ['neues Fahrzeug', '/vehicles?action=vehicle.create'],
    ['Fahrzeug hinzufügen', '/vehicles?action=vehicle.create'],
    ['Neuer Kundenauftrag', '/sales-orders/new'],
  ])('WHEN the user types "%s" THEN %s is the first create action (AUT-1637)', async (query, href) => {
    await ensureNamespaceLoaded('nav')
    const [first] = getPaletteSections(context('OWNER'), query).flatMap((section) => hrefs(section))
    expect(first).toBe(href)
  })

  it.each([
    ['new customer', '/customers?action=customer.create'],
    ['new vehicle', '/vehicles?action=vehicle.create'],
  ])('WHEN the user types "%s" in the English UI THEN %s is the first create action (AUT-1637)', async (query, href) => {
    await changeUiLanguage('en')
    try {
      const [first] = getPaletteSections(context('OWNER'), query).flatMap((section) => hrefs(section))
      expect(first).toBe(href)
    } finally {
      await changeUiLanguage('de')
    }
  })

  it('WHEN a create synonym is typed THEN non-create entries like Teilebedarf bestellen stay out (AUT-1637)', async () => {
    await ensureNamespaceLoaded('nav')
    const found = getPaletteSections(context('OWNER'), 'neu anlegen').flatMap((section) => hrefs(section))
    expect(found).toContain('/customers?action=customer.create')
    expect(found).not.toContain('/purchase-orders/shortages')
    expect(found).not.toContain('/workshop/capacity?hours=3&action=find-slot')
  })

  it('gives mechanics only the tyre storage search, no navigation or create entries (AUT-4182)', () => {
    expect(getPaletteSections(context('TECH'), '').flatMap((section) => hrefs(section))).toEqual(['/workshop/tyre-storage'])
    expect(getPaletteSections(context('TECH'), 'kennzeichen').flatMap((section) => hrefs(section))).toEqual(['/workshop/tyre-storage'])
    expect(getPaletteSections(context('TECH'), 'k:abc')).toEqual([])
    expect(getPaletteSections(context('TECH'), 'rechnung')).toEqual([])
    const sectionItems = getGlobalSearchQuickActionSections(null, accessForRole('TECH')).flatMap((section) => hrefs(section))
    expect(sectionItems).not.toContain('/workshop/intake')
    expect(sectionItems).not.toContain('/workshop/planner?action=create')
  })

  it('offers Reifensatz einlagern to OWNER, ADMIN and SALES but not to TECH, DEMO or ACCOUNTING (AUT-1130)', () => {
    const href = '/workshop/tyre-storage?action=tyreSet.create'
    for (const role of ['OWNER', 'ADMIN', 'SALES'] as const) {
      expect(createHrefs(role)).toContain(href)
    }
    for (const role of ['TECH', 'DEMO', 'ACCOUNTING'] as const) {
      const items = getGlobalSearchQuickActionSections(null, accessForRole(role)).flatMap((section) => hrefs(section))
      expect(items).not.toContain(href)
    }
  })

  it('offers Teilebedarf bestellen only to roles that may order requisitions (AUT-1575)', () => {
    const href = '/purchase-orders/shortages'
    for (const role of ['OWNER', 'ADMIN', 'SALES'] as const) {
      expect(createHrefs(role)).toContain(href)
    }
    for (const role of ['TECH', 'DEMO', 'ACCOUNTING'] as const) {
      const items = getGlobalSearchQuickActionSections(null, accessForRole(role)).flatMap((section) => hrefs(section))
      expect(items).not.toContain(href)
    }
  })

  it.each(['Fehlteile', 'Fehlmenge', 'missing parts'])('WHEN %s is typed THEN Teilebedarf is found for purchasers only (AUT-2783)', async (query) => {
    await ensureNamespaceLoaded('nav')
    await changeUiLanguage(query === 'missing parts' ? 'en' : 'de')
    try {
      const found = (role: 'SALES' | 'ACCOUNTING') =>
        getPaletteSections(context(role), query).flatMap((section) => hrefs(section))
      expect(found('SALES')).toContain('/purchase-orders/shortages')
      expect(found('ACCOUNTING')).not.toContain('/purchase-orders/shortages')
    } finally {
      await changeUiLanguage('de')
    }
  })

  it('offers Artikel anlegen to roles that manage inventory items, with the create dialog deep link (AUT-1446)', () => {
    const href = '/inventory?action=inventoryItem.create'
    expect(createHrefs('ADMIN')).toContain(href)
    const tech = getGlobalSearchQuickActionSections(null, accessForRole('TECH')).flatMap((section) => hrefs(section))
    expect(tech).not.toContain(href)
    const found = filterQuickActionSections(getGlobalSearchQuickActionSections(null, accessForRole('ADMIN')), 'Artikel anlegen')
    expect(found.flatMap((section) => hrefs(section))).toEqual([href])
  })

  it('offers Neuer Kostenvoranschlag with customer and vehicle of the context, not to TECH (AUT-1918)', () => {
    const base = '/workshop/estimates?action=estimate.create'
    expect(createHrefs('SALES')).toContain(base)
    const customerId = '0b8a0b44-5d53-4b8e-9f5e-1f0d2f6f6a11'
    const vehicleId = '5c1f0f0e-2a55-4f67-8d0f-5d3d1b6a7c22'
    const prefilled = getGlobalSearchQuickActionSections({ customerId, vehicleId }, accessForRole('SALES')).flatMap((section) => hrefs(section))
    const href = prefilled.find((item) => item.startsWith('/workshop/estimates'))
    const params = new URL(href ?? '', 'http://x').searchParams
    expect(params.get('action')).toBe('estimate.create')
    expect(params.get('quoteCustomerId')).toBe(customerId)
    expect(params.get('quoteVehicleId')).toBe(vehicleId)
    const found = filterQuickActionSections(getGlobalSearchQuickActionSections(null, accessForRole('SALES')), 'Kostenvoranschlag')
    expect(found.flatMap((section) => hrefs(section))).toEqual([base])
    const tech = getGlobalSearchQuickActionSections(null, accessForRole('TECH')).flatMap((section) => hrefs(section))
    expect(tech).not.toContain(base)
  })

  it('keeps the intake prefill for the work order entry', () => {
    const customerId = '0b8a0b44-5d53-4b8e-9f5e-1f0d2f6f6a11'
    const items = getGlobalSearchQuickActionSections({ customerId }, accessForRole('ADMIN')).flatMap((section) => hrefs(section))
    expect(items).toContain(`/workshop/intake?customerId=${customerId}`)
  })
})

describe('permission parity with the former role rules', () => {
  const ROLES = ['OWNER', 'ADMIN', 'TECH', 'SALES', 'DEMO', 'ACCOUNTING'] as const

  it('offers the admin-only settings tabs exactly to OWNER and ADMIN', () => {
    const managers = ROLES.filter((role) =>
      hrefs(getSettingsSection(context(role), getNavigationSection(context(role)))).includes('/settings/team'),
    )
    expect(managers).toEqual(['OWNER', 'ADMIN'])
  })

  it('offers palette sections to every role with access', () => {
    const offered = ROLES.filter((role) => getPaletteSections(context(role), '').length > 0)
    expect(offered).toEqual(['OWNER', 'ADMIN', 'TECH', 'SALES', 'DEMO', 'ACCOUNTING'])
    expect(getPaletteSections({ access: accessForRole(null), platformRole: null }, '')).toEqual([])
  })
})

describe('palette entry "Reifen vorbereiten öffnen" (AUT-1140)', () => {
  const prepareHrefs = (role: NonNullable<Role>, enabled: boolean) =>
    getPaletteSections(context(role), '', null, [], false, false, enabled).flatMap((section) => hrefs(section))

  it('WHEN the flag is off THEN no Cmd+K entry exists', () => {
    for (const role of ['OWNER', 'ADMIN', 'SALES'] as const) {
      expect(prepareHrefs(role, false)).not.toContain('/workshop/tyre-storage/prepare')
    }
  })

  it('WHEN the flag is on THEN roles that read tyre sets get the entry and others do not', () => {
    for (const role of ['OWNER', 'ADMIN', 'SALES'] as const) {
      expect(prepareHrefs(role, true)).toContain('/workshop/tyre-storage/prepare')
    }
    for (const role of ['DEMO', 'ACCOUNTING'] as const) {
      expect(prepareHrefs(role, true)).not.toContain('/workshop/tyre-storage/prepare')
    }
  })

  it.each([
    ['Rechnungsnummern', '/settings/finance'],
    ['IBAN', '/settings/legal-entities'],
    ['Stundensatz', '/settings/labor'],
    ['Mitglied einladen', '/settings/team'],
  ])('finds %s by the settings page keywords (AUT-1659)', (query, href) => {
    const sections = getPaletteSections(context('ADMIN'), query)
    expect(sections.flatMap(hrefs)).toContain(href)
  })

  it.each(['Rückruf', 'Kampagne', 'Herstelleraktion', 'Recall'])(
    'finds the open campaigns page by "%s" (AUT-1798)',
    (query) => {
      expect(getPaletteSections(context('SALES'), query).flatMap(hrefs)).toContain('/vehicles/open-campaigns')
    },
  )

  it.each(['Standzeit', 'Rohertrag', 'Langsteher', 'Marge', 'Bestandswert'])(
    'finds the stock reports page by "%s" (AUT-1730)',
    (query) => {
      expect(getPaletteSections(context('SALES'), query).flatMap(hrefs)).toContain('/vehicle-stock/reports')
    },
  )

  it('offers direct report-tab links with the tab in the URL (AUT-1730)', () => {
    const standzeit = getPaletteSections(context('SALES'), 'Standzeit-Bericht').flatMap(hrefs)
    const rohertrag = getPaletteSections(context('SALES'), 'Rohertrag-Bericht').flatMap(hrefs)
    expect(standzeit).toContain('/vehicle-stock/reports?tab=age')
    expect(rohertrag).toContain('/vehicle-stock/reports?tab=margin')
  })

  it('keeps the report links out of the palette for roles that cannot open the reports (AUT-1730)', () => {
    expect(getPaletteSections(context('TECH'), 'Rohertrag').flatMap(hrefs).filter((h) => h.startsWith('/vehicle-stock/reports'))).toEqual([])
  })

  it.each(['Kommission', 'Teile bereitstellen', 'Pick'])('finds the parts picking page by "%s" (AUT-2053)', (query) => {
    expect(getPaletteSections(context('SALES'), query).flatMap(hrefs)).toContain('/workshop/pick-list')
  })

  it('keeps the parts picking page out of the palette for TECH (AUT-2053)', () => {
    expect(getPaletteSections(context('TECH'), 'Kommission').flatMap(hrefs)).not.toContain('/workshop/pick-list')
  })

  it('keeps the open campaigns page out of the palette for roles without vehicle.notice.plan (AUT-1798)', () => {
    expect(getPaletteSections(context('TECH'), 'Rückruf').flatMap(hrefs)).not.toContain('/vehicles/open-campaigns')
  })

  it('keeps admin-only settings pages out of the palette for other roles (AUT-1659)', () => {
    expect(getPaletteSections(context('SALES'), 'IBAN').flatMap(hrefs)).not.toContain('/settings/legal-entities')
  })

  it.each([
    ['Invoice numbers', '/settings/finance'],
    ['IBAN', '/settings/legal-entities'],
    ['Hourly rate', '/settings/labor'],
    ['Invite member', '/settings/team'],
  ])('finds %s by the settings page keywords in the English UI (AUT-1659)', async (query, href) => {
    await changeUiLanguage('en')
    try {
      expect(getPaletteSections(context('ADMIN'), query).flatMap(hrefs)).toContain(href)
    } finally {
      await changeUiLanguage('de')
    }
  })
})

describe('palette entries of the planner header (AUT-2081)', () => {
  it('WHEN the user types "Planer" THEN Heute, Zurück and Weiter open the planner with their action id', () => {
    const found = getPaletteSections(context('OWNER'), 'Planer:').flatMap((section) => hrefs(section))
    expect(found).toEqual(
      expect.arrayContaining([
        '/workshop/planner?action=planner.today',
        '/workshop/planner?action=planner.previous',
        '/workshop/planner?action=planner.next',
      ]),
    )
  })
})

describe('palette planner entries keep the shown date (AUT-2081)', () => {
  it('WHEN the palette opens on the planner THEN the links keep date and view', () => {
    const found = getPaletteSections(context('OWNER'), 'Planer:', null, [], false, false, false, {
      pathname: '/workshop/planner',
      search: '?date=2026-09-15&view=week',
    }).flatMap((section) => hrefs(section))
    expect(found).toContain('/workshop/planner?date=2026-09-15&view=week&action=planner.next')
  })

  it('WHEN the palette opens on another page THEN the links carry no date', () => {
    const found = getPaletteSections(context('OWNER'), 'Planer:', null, [], false, false, false, {
      pathname: '/customers',
      search: '?date=2026-09-15',
    }).flatMap((section) => hrefs(section))
    expect(found).toContain('/workshop/planner?action=planner.next')
  })
})

describe('palette time clock links (AUT-3020)', () => {
  const MONTH = '/hr/clock?view=month'
  const found = (query: string, role: NonNullable<Role> = 'ADMIN') =>
    getPaletteSections(context(role), query).flatMap((section) => hrefs(section))
  const terms = ['Zeiterfassung', 'Stempeluhr', 'stempeln', 'Anwesenheit', 'Kommen', 'Gehen', 'Pause', 'time clock', 'attendance']

  afterEach(() => changeUiLanguage('de'))

  it.each(['de', 'en'] as const)('WHEN a time clock term is searched in %s THEN the time clock is the first hit', async (language) => {
    await changeUiLanguage(language)

    for (const term of terms) {
      for (const role of ['ADMIN', 'SALES'] as const) expect(found(term, role)[0], `${role} ${term}`).toBe('/hr/clock')
    }
  })

  it.each(['de', 'en'] as const)('WHEN payroll terms are searched in %s THEN the month evaluation is the first hit', async (language) => {
    await changeUiLanguage(language)

    for (const term of ['Lohn', 'Monatsauswertung', 'payroll']) expect(found(term)[0], term).toBe(MONTH)
  })

  it('WHEN ACCOUNTING searches payroll terms THEN the month evaluation is the first hit (AUT-3018)', () => {
    expect(found('Lohn', 'ACCOUNTING')[0]).toBe(MONTH)
  })

  it.each(['de', 'en'] as const)('WHEN a working time limit term is searched in %s THEN the limits are offered to team readers only', async (language) => {
    await changeUiLanguage(language)

    const term = language === 'de' ? 'Ruhezeit' : 'rest period'
    expect(found(term)).toContain('/hr/clock?view=rules')
    expect(found(term, 'SALES')).not.toContain('/hr/clock?view=rules')
    expect(found(term, 'ACCOUNTING')).not.toContain('/hr/clock?view=rules')
  })

  it('WHEN a custom-role member reads team attendance THEN no limits link is offered (AUT-4919)', () => {
    const member = { access: accessWith(['hr.attendance.read', 'hr.attendance.punch']), platformRole: null, tenantRole: '' }
    const offered = getPaletteSections(member, 'Ruhezeit').flatMap((section) => hrefs(section))

    expect(offered).not.toContain('/hr/clock?view=rules')
  })

  it('WHEN a member may not read team attendance THEN no month evaluation is offered', () => {
    for (const term of ['Lohn', 'Monatsauswertung', 'Zeiterfassung']) expect(found(term, 'SALES'), term).not.toContain(MONTH)
  })

  it('WHEN a member holds no time clock permission THEN no time clock hit is offered', () => {
    const access = toAccess({ permissions: ['workshop.order.read'], uiProfile: 'STANDARD', permissionsVersion: 'test-no-clock' })
    const links = getPaletteSections({ access, platformRole: null }, 'Zeiterfassung').flatMap((section) => hrefs(section))

    expect(links).not.toContain('/hr/clock')
    expect(links).not.toContain(MONTH)
  })

  it('WHEN nothing is typed THEN the palette stays without the extra links', () => {
    expect(found('')).not.toContain('/hr/clock')
    expect(found('')).not.toContain(MONTH)
  })
})

describe('palette staged boxes link (AUT-4092)', () => {
  const STAGED = '/workshop/pick-list?view=staged'
  const found = (query: string) => getPaletteSections(context('ADMIN'), query).flatMap((section) => hrefs(section))

  it('links the staged boxes view next to the pick queue', () => {
    expect(found('Bereitgelegt')).toContain(STAGED)
  })
})

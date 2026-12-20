import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_AGENT } from './helpers/de-agent'
import { expectNoCriticalA11yViolations } from './utils/a11y'
import { expectPaletteActions, openPalette } from './utils/palette'

test.describe('Agent Supervision Screen (AUT-401)', () => {
  test.describe.configure({ mode: 'serial' })
  const mockProposals = [
    {
      id: 'prop-1',
      tenant_id: 'test-tenant',
      trace_id: '11111111-1111-1111-1111-111111111111',
      action_type: 'sales_order.apply_discount',
      tier: 'PROPOSE',
      status: 'PENDING',
      payload_json: {
        agent_id: 'sales-agent',
        entity_type: 'SalesOrder',
        entity_id: 'so-123',
        amount_cents: 15000,
      },
      preview_json: {
        diff: '- 150.00 EUR discount',
      },
      decided_by: null,
      decided_at: null,
      reason: null,
      expires_at: '2026-10-11T12:00:00.000Z',
      created_at: '2026-10-04T12:00:00.000Z',
      updated_at: '2026-10-04T12:00:00.000Z',
    },
    {
      id: 'prop-2',
      tenant_id: 'test-tenant',
      trace_id: '22222222-2222-2222-2222-222222222222',
      action_type: 'payment.refund_customer',
      tier: 'HUMAN_ONLY',
      status: 'PENDING',
      payload_json: {
        agent_id: 'billing-agent',
        entity_type: 'Customer',
        entity_id: 'cust-456',
        amount_cents: 50000,
      },
      preview_json: null,
      decided_by: null,
      decided_at: null,
      reason: null,
      expires_at: '2026-10-11T12:00:00.000Z',
      created_at: '2026-10-04T12:00:00.000Z',
      updated_at: '2026-10-04T12:00:00.000Z',
    },
    {
      id: 'prop-3',
      tenant_id: 'test-tenant',
      trace_id: '33333333-3333-3333-3333-333333333333',
      action_type: 'workshop_order.add_line',
      tier: 'PROPOSE',
      status: 'PENDING',
      payload_json: {
        agent_id: 'workshop-agent',
        workshop_order_id: '44444444-4444-4444-4444-444444444444',
        line_item: { description: 'Bremsbeläge', type: 'PART', quantity: 1, unit_price: 89 },
      },
      effective_summary: {
        target_type: 'WorkshopOrder',
        target_id: '44444444-4444-4444-4444-444444444444',
        amount_eur: 89,
      },
      workshop_order_summary: {
        id: '44444444-4444-4444-4444-444444444444',
        order_number: 'WO-2026-0001',
        customer_name: 'Susi Sorglos',
        vehicle_registration: 'W-12345X',
        vehicle_description: '2019 Volkswagen Golf',
      },
      preview_json: null,
      decided_by: null,
      decided_at: null,
      reason: null,
      expires_at: '2026-10-11T12:00:00.000Z',
      created_at: '2026-10-04T12:00:00.000Z',
      updated_at: '2026-10-04T12:00:00.000Z',
    },
  ]

  // AUT-2794: two more open positions of the same order, identical to each other, to compare the Strg+K entries.
  for (const [id, trace] of [['prop-4', '44444444-4444-4444-4444-444444444441'], ['prop-5', '44444444-4444-4444-4444-444444444442']]) {
    mockProposals.push({
      ...mockProposals[2],
      id,
      trace_id: trace,
      payload_json: {
        agent_id: 'workshop-agent',
        workshop_order_id: '44444444-4444-4444-4444-444444444444',
        line_item: { description: 'Innenraumfilter erneuern', type: 'LABOR', quantity: 1, unit_price: 38.4 },
      },
    })
  }

  const mockLogs = [
    {
      id: 'log-1',
      tenantId: 'test-tenant',
      traceId: '11111111-1111-1111-1111-111111111111',
      actorType: 'AGENT',
      agentId: 'sales-agent',
      actionType: 'sales_order.apply_discount',
      tier: 'PROPOSE',
      status: 'EXECUTED',
      onBehalfOfUserId: 'supervisor-1',
      reversible: true,
      createdAt: '2026-10-04T12:05:00.000Z',
    },
    {
      id: 'log-2',
      tenantId: 'test-tenant',
      traceId: '22222222-2222-2222-2222-222222222222',
      actorType: 'AGENT',
      agentId: 'sales-agent',
      actionType: 'payment.record',
      tier: 'HUMAN_ONLY',
      status: 'PENDING',
      onBehalfOfUserId: 'supervisor-1',
      reversible: false,
      createdAt: '2026-10-04T12:06:00.000Z',
    },
  ]

  const mockTraceDetail = {
    logs: mockLogs,
    auditEntries: [
      {
        id: 'audit-1',
        tenantId: 'test-tenant',
        entityType: 'SalesOrder',
        entityId: 'so-123',
        action: 'UPDATE',
        actorName: 'Supervisor',
        actorType: 'USER',
        occurredAt: '2026-10-04T12:05:01.000Z',
      },
    ],
  }

  test.beforeEach(async ({ page }) => {
    // Mock Sites API
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      })
    })

    await page.route(
      AutoCorePage.apiRouteMatcher('/api/agent-supervision/triage'),
      async (route) => {
        if (route.request().method() === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: mockProposals.map((proposal) => ({
                kind: 'PENDING_APPROVAL',
                entity_id: proposal.id,
                // Tenant-wide proposals (discount, payment.*) have no site (AUT-1224)
                site_id: null,
                reason: 'AGENT_PROPOSAL_PENDING',
                created_at: proposal.created_at,
                due_at: proposal.expires_at,
                record_link: '/agent/supervision',
                allowed_action: 'APPROVE_REJECT',
              })),
              next_cursor: null,
            }),
          })
          return
        }
        await route.continue()
      },
    )

    // Mock Agent Proposals API
    await page.route(AutoCorePage.apiRouteMatcher('/api/agent-proposals'), async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              ...mockProposals,
              // Decided proposal: not in triage, must not appear in "Nur ausstehend"
              { ...mockProposals[0], id: 'prop-done', status: 'EXECUTED' },
            ],
          }),
        })
        return
      }
      await route.continue()
    })

    // Mock Agent Actions API
    await page.route(AutoCorePage.apiRouteMatcher('/api/agent-actions'), async (route) => {
      const url = route.request().url()
      if (url.includes('11111111-1111-1111-1111-111111111111')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(mockTraceDetail),
        })
        return
      }

      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: mockLogs }),
        })
        return
      }
      await route.continue()
    })
  })

  async function waitForSupervisionShell(page: import('@playwright/test').Page) {
    await page.waitForSelector('[data-testid="agent-supervision-page"]', { timeout: 60_000 })
    await expect(page.getByRole('heading', { level: 1, name: DE_AGENT.header.title })).toBeVisible({
      timeout: 30_000,
    })
  }

  test('renders safety note behind info icon, proposal queue, and passes axe a11y', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const corePage = new AutoCorePage(page, DE_AGENT.header.title)
    await corePage.navigate('/agent/supervision')
    await waitForSupervisionShell(page)

    // Compact header: no persistent banner, safety text available behind the info icon
    await expect(page.getByTestId('agent-safety-banner')).toHaveCount(0)
    const safetyInfo = page.getByTestId('agent-safety-info')
    await expect(safetyInfo).toBeVisible()
    await safetyInfo.click()
    await expect(page.getByText(DE_AGENT.banner.description)).toBeVisible()

    // Verify proposals queue
    await expect(page.getByTestId('proposal-card-prop-1')).toBeVisible()
    await expect(page.getByTestId('approve-btn-prop-1')).toBeVisible()
    await expect(page.getByTestId('reject-btn-prop-1')).toBeVisible()

    // CRITICAL SAFETY GUARD: HUMAN_ONLY has no approve button, shows "Do this manually", but has reject button
    await expect(page.getByTestId('proposal-card-prop-2')).toBeVisible()
    await expect(page.getByTestId('approve-btn-prop-2')).not.toBeVisible()
    await expect(page.getByTestId('reject-btn-prop-2')).toBeVisible()
    await expect(page.getByText(DE_AGENT.approvals.doManually)).toBeVisible()
    await expect(page.locator('[data-testid^="proposal-card-"]')).toHaveCount(mockProposals.length)
    await testInfo.attach('pending-only-tenant-wide-human-only-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    // Axe a11y audit on Approvals view
    await expectNoCriticalA11yViolations(page)
  })

  // AUT-2724: approve / reject are registry actions with one child per pending proposal, also offered in Strg+K.
  for (const width of [375, 1280]) {
    test(`WHEN the inbox lists pending proposals at ${width}px THEN approve and reject are in Strg+K`, async ({ page }, testInfo) => {
      test.setTimeout(90_000)
      await page.setViewportSize({ width, height: 812 })
      await new AutoCorePage(page, DE_AGENT.header.title).navigate('/agent/supervision')
      await waitForSupervisionShell(page)
      await expect(page.getByTestId('approve-btn-prop-1')).toBeVisible()
      await expectPaletteActions(page, [
        new RegExp(DE_AGENT.approvals.approveProposalAction),
        new RegExp(DE_AGENT.approvals.rejectProposalAction),
      ], async () => {
      await testInfo.attach(`registry-parity-agent-approvals-palette-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
    })
  }

  // AUT-2794: the child entries of "Vorschlag freigeben" carry the position title (name, amount) and order, customer and plate.
  test('WHEN three line proposals of one order are open and Strg+K drills into approve THEN every entry shows position, amount, order and customer, none reads the same, and the toast names the position', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const problems: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') problems.push(`console: ${msg.text()}`)
    })
    page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`))
    page.on('response', (res) => {
      if (res.status() >= 400) problems.push(`${res.status()}: ${res.url()}`)
    })
    // The smoke run has no backend: answer the shell's side requests so only real errors show up in `problems`.
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ mechanics: [], bays: [] }) }),
    )
    await page.route(/\/api\/agent-proposals\/[^/]+\/approve$/, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) }),
    )
    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, DE_AGENT.header.title).navigate('/agent/supervision')
    await waitForSupervisionShell(page)
    await expect(page.getByTestId('approve-btn-prop-3')).toBeVisible()
    await openPalette(page)
    await page.getByRole('option', { name: new RegExp(DE_AGENT.approvals.approveProposalAction) }).first().click()
    const entries = page.getByRole('option').filter({ hasText: 'WO-2026-0001' })
    await expect(entries).toHaveCount(3)
    for (const entry of await entries.all()) {
      await expect(entry).toContainText('Susi Sorglos')
      await expect(entry).toContainText('W-12345X')
    }
    await expect(entries.filter({ hasText: /Teil: Bremsbeläge · €\s89,00/ })).toHaveCount(1)
    // Visible, not only present in the DOM: no label or subline may be cut off by line clamping.
    for (const entry of await entries.all()) {
      for (const line of await entry.locator('span').all()) {
        const clipped = await line.evaluate((el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)
        expect(clipped).toBe(false)
      }
    }
    const texts = (await entries.allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim())
    expect(new Set(texts).size).toBe(texts.length)
    await testInfo.attach('agent-approve-palette-three-entries-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await entries.filter({ hasText: 'Bremsbeläge' }).click()
    await expect(page.getByText(/Genehmigt: Teil: Bremsbeläge · €\s89,00/)).toBeVisible()
    // Screenshot only once the toast has finished fading in.
    await expect(page.getByText(/Genehmigt: Teil: Bremsbeläge/).locator('xpath=ancestor-or-self::li[1]')).toHaveCSS('opacity', '1')
    await testInfo.attach('agent-approve-toast-names-position-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(problems).toEqual([])
  })

  test.describe('AUT-1245 touch targets', () => {
    test.use({ hasTouch: true })
    for (const viewport of [
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ]) {
      test(`WHEN the inbox is opened with touch at ${viewport.width}px THEN approve and reject are at least 44px high, 8px apart, without page scroll`, async ({ page }, testInfo) => {
        test.setTimeout(90_000)
        const problems: string[] = []
        page.on('console', (msg) => {
          if (msg.type() === 'error') problems.push(`console: ${msg.text()}`)
        })
        page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`))
        page.on('response', (res) => {
          if (res.status() >= 400) problems.push(`${res.status()}: ${res.url()}`)
        })
        await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
          route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
        )
        // Later route wins: an overdue loaner (renders TriageCard) first, then the pending proposals.
        await page.route(AutoCorePage.apiRouteMatcher('/api/agent-supervision/triage'), (route) =>
          route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: [
                {
                  kind: 'OVERDUE_LOANER',
                  entity_id: 'loaner-1',
                  site_id: null,
                  reason: 'LOANER_RETURN_OVERDUE',
                  created_at: '2026-10-04T12:00:00.000Z',
                  due_at: null,
                  record_link: '/agent/supervision',
                  allowed_action: 'OPEN_RECORD',
                },
                ...['prop-1', 'prop-2', 'prop-3'].map((id) => ({
                  kind: 'PENDING_APPROVAL',
                  entity_id: id,
                  site_id: null,
                  reason: 'AGENT_PROPOSAL_PENDING',
                  created_at: '2026-10-04T12:00:00.000Z',
                  due_at: null,
                  record_link: '/agent/supervision',
                  allowed_action: 'APPROVE_REJECT',
                })),
              ],
              next_cursor: null,
            }),
          }),
        )
        await page.setViewportSize(viewport)
        const corePage = new AutoCorePage(page, DE_AGENT.header.title)
        await corePage.navigate('/agent/supervision')
        await waitForSupervisionShell(page)

        const approve = page.getByTestId('approve-btn-prop-1')
        const reject = page.getByTestId('reject-btn-prop-1')
        await expect(approve).toBeVisible()
        const approveBox = (await approve.boundingBox())!
        const rejectBox = (await reject.boundingBox())!
        expect(approveBox.height).toBeGreaterThanOrEqual(44)
        expect(rejectBox.height).toBeGreaterThanOrEqual(44)
        const gap = Math.max(rejectBox.x - (approveBox.x + approveBox.width), approveBox.x - (rejectBox.x + rejectBox.width))
        const stackedGap = Math.max(rejectBox.y - (approveBox.y + approveBox.height), approveBox.y - (rejectBox.y + rejectBox.height))
        expect(Math.max(gap, stackedGap)).toBeGreaterThanOrEqual(8)
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
        for (const id of ['tab-approvals', 'tab-activity', 'tab-decision-shadow']) {
          expect((await page.getByTestId(id).boundingBox())!.height, id).toBeGreaterThanOrEqual(44)
        }
        const open = page.getByTestId('triage-open-loaner-1')
        await expect(open).toBeVisible()
        expect((await open.boundingBox())!.height).toBeGreaterThanOrEqual(44)
        await testInfo.attach(`aut-1245-touch-targets-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
        expect(problems).toEqual([])
      })
    }
  })

  test.describe('AUT-1245 mouse stays compact', () => {
    test.use({ hasTouch: false })
    test('WHEN the inbox is opened with a mouse at 1024px THEN approve and reject stay compact (below 44px)', async ({ page }, testInfo) => {
      test.setTimeout(90_000)
      await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
      )
      await page.setViewportSize({ width: 1024, height: 768 })
      const corePage = new AutoCorePage(page, DE_AGENT.header.title)
      await corePage.navigate('/agent/supervision')
      await waitForSupervisionShell(page)

      const approve = page.getByTestId('approve-btn-prop-1')
      const reject = page.getByTestId('reject-btn-prop-1')
      await expect(approve).toBeVisible()
      expect((await approve.boundingBox())!.height).toBeLessThan(44)
      expect((await reject.boundingBox())!.height).toBeLessThan(44)
      for (const id of ['tab-approvals', 'tab-activity', 'tab-decision-shadow']) {
        expect((await page.getByTestId(id).boundingBox())!.height, id).toBeLessThan(44)
      }
      await testInfo.attach('aut-1245-touch-targets-de-1024-mouse', { body: await page.screenshot(), contentType: 'image/png' })
    })
  })

  test('switches tabs to Activity view, exercises date filters, and passes axe a11y', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, DE_AGENT.header.title)
    await corePage.navigate('/agent/supervision')

    // Switch to Activity tab
    const activityTab = page.getByTestId('tab-activity')
    await activityTab.click()

    await expect(page.getByTestId('activity-tab')).toBeVisible()
    await expect(page.getByTestId('activity-table')).toBeVisible()
    const row = page.getByTestId('activity-row-log-1')
    await expect(row).toBeVisible()
    await expect(row.getByText(DE_AGENT.actionTypes.sales_order_apply_discount.label)).toBeVisible()
    await expect(row.getByText('sales_order.apply_discount')).toHaveCount(0)
    await testInfo.attach('aut-1225-activity-labels-de', { body: await page.screenshot(), contentType: 'image/png' })
    // AUT-2222: a manual-only type added by this ticket shows its plain title
    const manualRow = page.getByTestId('activity-row-log-2')
    await expect(manualRow.getByText(DE_AGENT.actionTypes.payment_record.label)).toBeVisible()
    await expect(manualRow.getByText('payment.record')).toHaveCount(0)
    await testInfo.attach('aut-2222-activity-payment-record-de', { body: await page.screenshot(), contentType: 'image/png' })

    // Date range filters are present and usable
    const startDateInput = page.getByTestId('filter-start-date-input')
    const endDateInput = page.getByTestId('filter-end-date-input')
    await expect(startDateInput).toBeVisible()
    await expect(endDateInput).toBeVisible()
    await expect(startDateInput).toHaveAttribute('placeholder', 'TT.MM.JJJJ')
    await startDateInput.fill('01.10.2026')
    await endDateInput.fill('04.10.2026')
    await expect(startDateInput).toHaveValue('01.10.2026')

    // Axe a11y audit on Activity view
    await expectNoCriticalA11yViolations(page)
  })

  test('uses the same spelling in menu and page heading (AUT-1247)', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, DE_AGENT.header.title)
    await corePage.navigate('/agent/supervision')

    await expect(page.getByRole('heading', { level: 1, name: 'Agentenüberwachung' })).toBeVisible()
    await expect(page.getByText('Agenten-Überwachung')).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Agentenüberwachung' }).first()).toBeVisible()
    await testInfo.attach('aut-1247-spelling-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('shows read-only decision shadow rows, filters by use case, and passes axe a11y', async ({ page }) => {
    const shadowRequests: string[] = []
    const mockShadowLogs = [
      {
        id: 'shadow-1',
        traceId: '33333333-3333-3333-3333-333333333333',
        useCase: 'document_sort',
        suggestion: {
          choice: 'Lieferschein',
          confidence: 0.6,
          rationale: 'Made-up delivery note keywords',
        },
        actualOutcome: { choice: 'Rechnung', source: 'heuristic_classifier' },
        latencyMs: 95,
        error: null,
        provider: 'openrouter-jev',
        model: 'typesafe/jev-1.13',
        match: false,
        createdAt: '2026-10-02T09:30:00.000Z',
      },
      {
        id: 'shadow-2',
        traceId: '44444444-4444-4444-4444-444444444444',
        useCase: 'import_row_matching',
        suggestion: null,
        actualOutcome: { choice: 'create_new', source: 'import_dry_run' },
        latencyMs: null,
        error: 'provider down',
        provider: 'openrouter-jev',
        model: null,
        match: null,
        createdAt: '2026-10-04T16:00:00.000Z',
      },
    ]

    await page.route(AutoCorePage.apiRouteMatcher('/api/decision-shadow-logs'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.fulfill({
          status: 405,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Read-only resource' }),
        })
        return
      }
      shadowRequests.push(route.request().url())
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: mockShadowLogs, nextCursor: null }),
      })
    })

    const corePage = new AutoCorePage(page, DE_AGENT.header.title)
    await corePage.navigate('/agent/supervision')

    await page.getByTestId('tab-decision-shadow').click()

    const shadowTab = page.getByTestId('decision-shadow-tab')
    await expect(shadowTab).toBeVisible()
    await expect(page.getByTestId('decision-shadow-row-shadow-1')).toContainText('Lieferschein')
    await expect(page.getByTestId('decision-shadow-row-shadow-2')).toContainText('provider down')
    // Filters apply on change, and the tab exposes no apply or write action
    await expect(shadowTab.getByRole('button', { name: /apply/i })).toHaveCount(0)

    await page.getByTestId('filter-decision-shadow-use-case-select').selectOption('document_sort')
    await expect.poll(() => shadowRequests.some((url) => url.includes('useCase=document_sort'))).toBe(true)

    await expectNoCriticalA11yViolations(page)
  })
})

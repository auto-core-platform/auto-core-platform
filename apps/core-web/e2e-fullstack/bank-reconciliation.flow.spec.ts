import { expect, test } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { seedBankReconciliationScenario } from './bank-reconciliation.flow.support.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { dropShownTenantAfterFakedSwitch, gotoWithReadySession } from './harness.ts'

const TENANT_B = {
  id: 'e2e-bank-tenant-b',
  name: 'Mandant B Autohaus',
  slug: 'mandant-b-autohaus',
}

test.describe('Bank reconciliation keyboard review flow (AUT-1004 Scenarios 2, 3 & Anti-criterion)', () => {
  test('Enter confirms top suggestion and advances focus; Undo restores transaction and ISSUED invoice; arrow keys do not confirm', async ({
    page,
    request,
  }, testInfo) => {
    const fixture = loadE2eFullstackFixture()
    const scenario = await seedBankReconciliationScenario(request, fixture)

    const confirmRequests: string[] = []
    page.on('request', (req) => {
      if (req.method() === 'POST' && req.url().includes('/confirm')) {
        confirmRequests.push(req.url())
      }
    })

    await gotoWithReadySession(page, '/finance/bank-reconciliation')
    await expect(page.getByRole('heading', { level: 1, name: deFinance.bankReconciliation.title })).toBeVisible()
    await expect(page.getByText(scenario.invoiceNumber).first()).toBeVisible()

    // Anti-criterion & Scenario 4: arrow keys move selection without confirming anything
    const secondOption = page.getByRole('option', { name: /Zweiter Auftraggeber/i })
    await page.keyboard.press('ArrowDown')
    await expect(secondOption).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('button', { name: deFinance.bankReconciliation.actions.undo })).toHaveCount(0)
    await testInfo.attach('bank-reconciliation-arrow-down-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.keyboard.press('ArrowUp')
    const listbox = page.getByRole('listbox', { name: deFinance.bankReconciliation.aria.transactionsList })
    await secondOption.scrollIntoViewIfNeeded()
    await listbox.hover()
    await page.mouse.wheel(0, 240)
    await page.mouse.wheel(0, -240)
    expect(confirmRequests).toHaveLength(0)

    const firstOption = page.getByRole('option', { name: /Max Muster/i })
    await expect(firstOption).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm, exact: true })).toBeEnabled()
    const confirmResponsePromise = page.waitForResponse(
      (res) => res.request().method() === 'POST' && res.url().includes('/confirm'),
      { timeout: 15_000 },
    )
    await page.keyboard.press('Enter')
    const confirmResponse = await confirmResponsePromise
    expect(
      confirmResponse.ok(),
      `POST /confirm failed: ${confirmResponse.status()} ${await confirmResponse.text()}`,
    ).toBeTruthy()

    await expect(page.getByRole('button', { name: deFinance.bankReconciliation.actions.undo })).toBeVisible()
    await expect(firstOption).toHaveCount(0)
    await expect(secondOption).toHaveAttribute('aria-selected', 'true')
    expect(confirmRequests).toHaveLength(1)

    const paidRes = await request.get(`${scenario.apiBase}/sales/invoices/${scenario.invoiceId}`, {
      headers: scenario.headers,
    })
    expect(paidRes.ok()).toBeTruthy()
    const paidInvoice = (await paidRes.json()) as { status: string }
    expect(paidInvoice.status).toBe('PAID')

    await testInfo.attach('bank-reconciliation-confirmed-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    // Scenario 3: click Undo in toast -> transaction and suggestion are back, confirm toast is dismissed, invoice is ISSUED
    await page.getByRole('button', { name: deFinance.bankReconciliation.actions.undo }).click()
    await expect(page.getByText(deFinance.bankReconciliation.toast.undone)).toBeVisible()
    await expect(
      page.getByText(
        deFinance.bankReconciliation.toast.confirmed.replace('{{invoiceNumber}}', scenario.invoiceNumber),
      ),
    ).toHaveCount(0)
    await expect(firstOption).toBeVisible()
    await expect(firstOption).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText(scenario.invoiceNumber).first()).toBeVisible()
    await expect(page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm, exact: true })).toBeEnabled()

    const issuedRes = await request.get(`${scenario.apiBase}/sales/invoices/${scenario.invoiceId}`, {
      headers: scenario.headers,
    })
    expect(issuedRes.ok()).toBeTruthy()
    const restoredInvoice = (await issuedRes.json()) as { status: string }
    expect(restoredInvoice.status).toBe('ISSUED')

    await testInfo.attach('bank-reconciliation-undone-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(page.getByRole('heading', { level: 1, name: deFinance.bankReconciliation.title })).toBeVisible()
    // Below lg the detail opens as a sheet after tapping the row (AUT-1330).
    await firstOption.click()
    const confirmBtn = page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm, exact: true })
    const ignoreBtn = page.getByRole('button', { name: deFinance.bankReconciliation.actions.ignore })
    await confirmBtn.scrollIntoViewIfNeeded()
    await expect(confirmBtn).toBeVisible()
    await expect(ignoreBtn).toBeVisible()
    await testInfo.attach('bank-reconciliation-undone-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('Anti-criterion: tenant switch clears the transaction list and undo entry', async ({
    page,
    request,
  }, testInfo) => {
    const fixture = loadE2eFullstackFixture()
    const scenario = await seedBankReconciliationScenario(request, fixture)

    let switched = false
    let lastSession: Record<string, unknown> | null = null

    await page.route('**/api/auth/me', async (route) => {
      const response = await route.fetch()
      const session = (await response.json()) as Record<string, unknown>
      lastSession = session
      const existingMemberships = Array.isArray(session.memberships)
        ? (session.memberships as Array<{ tenantId: string }>).filter((m) => m.tenantId !== TENANT_B.id)
        : []

      await route.fulfill({
        response,
        json: {
          ...session,
          memberships: [
            ...existingMemberships,
            {
              tenantId: TENANT_B.id,
              tenantName: TENANT_B.name,
              tenantSlug: TENANT_B.slug,
              role: 'OWNER',
              isActive: switched,
            },
          ],
          ...(switched
            ? {
                activeTenant: TENANT_B,
                activeRole: 'OWNER',
                bankReconciliationEnabled: true,
              }
            : {}),
        },
      })
    })

    await page.route('**/api/auth/switch-tenant', async (route) => {
      switched = true
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        json: {
          ...lastSession,
          activeTenant: TENANT_B,
          activeRole: 'OWNER',
          bankReconciliationEnabled: true,
        },
      })
    })

    await page.route('**/api/bank-reconciliation/transactions**', async (route) => {
      if (!switched) {
        await route.continue()
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        json: { data: [], meta: { nextCursor: null, hasNextPage: false } },
      })
    })

    await dropShownTenantAfterFakedSwitch(page, () => switched)

    const session = await gotoWithReadySession(page, '/finance/bank-reconciliation')
    await expect(page.getByText(scenario.invoiceNumber).first()).toBeVisible()

    // Confirm first transaction to create an active undo entry
    await expect(page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm, exact: true })).toBeEnabled()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: deFinance.bankReconciliation.actions.undo })).toBeVisible()

    // Switch tenant via sidebar
    await page.getByRole('button', { name: new RegExp(session.activeTenant.name) }).click()
    await page.getByRole('menuitem', { name: `Zu ${TENANT_B.name} wechseln` }).click()

    await expect(page.getByRole('button', { name: new RegExp(TENANT_B.name) })).toBeVisible()
    await expect(page.getByText(deFinance.bankReconciliation.emptyTitle)).toBeVisible()
    await expect(page.getByRole('option', { name: /Max Muster/i })).toHaveCount(0)
    await expect(page.getByRole('option', { name: /Zweiter Auftraggeber/i })).toHaveCount(0)
    await expect(page.getByRole('button', { name: deFinance.bankReconciliation.actions.undo })).toHaveCount(0)

    await testInfo.attach('bank-reconciliation-tenant-switch-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(page.getByText(deFinance.bankReconciliation.emptyTitle)).toBeVisible()
    await testInfo.attach('bank-reconciliation-tenant-switch-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('Bank reconciliation persistent undo (AUT-1098)', () => {
  test('confirmed allocation can be undone from Zugeordnet tab after reload and via Cmd+K with confirmation', async ({
    page,
    request,
  }, testInfo) => {
    const fixture = loadE2eFullstackFixture()
    const scenario = await seedBankReconciliationScenario(request, fixture)

    await gotoWithReadySession(page, '/finance/bank-reconciliation')
    const targetOption = page.getByRole('option', { name: new RegExp(scenario.invoiceNumber) })
    await expect(targetOption).toBeVisible()
    await targetOption.click()
    await expect(page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm, exact: true })).toBeEnabled()

    // Confirm top suggestion
    const confirmResponsePromise = page.waitForResponse(
      (res) => res.request().method() === 'POST' && res.url().includes('/confirm'),
      { timeout: 15_000 },
    )
    await page.keyboard.press('Enter')
    const confirmResponse = await confirmResponsePromise
    expect(confirmResponse.ok()).toBeTruthy()

    // Reload page so any in-memory toast/undo state is gone
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: deFinance.bankReconciliation.title })).toBeVisible()

    // Switch to Zugeordnet tab
    await page.getByRole('tab', { name: deFinance.bankReconciliation.filters.matched }).click()
    const matchedOption = page.getByRole('option', { name: new RegExp(scenario.invoiceNumber) })
    await expect(matchedOption).toBeVisible()
    await matchedOption.click()

    const undoButton = page.getByRole('button', { name: deFinance.bankReconciliation.actions.undo })
    await expect(undoButton).toBeVisible()
    await testInfo.attach('bank-reconciliation-matched-undo-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    // Invoke Undo via Cmd+K -> opens confirmation dialog
    await page.keyboard.press('Control+k')
    const cmdkUndoItem = page.getByRole('option', { name: new RegExp(deFinance.bankReconciliation.actions.undo) })
    await expect(cmdkUndoItem).toBeVisible()
    await cmdkUndoItem.click()

    const confirmUndoButton = page.getByRole('button', { name: deFinance.bankReconciliation.undoDialog.confirm })
    await expect(confirmUndoButton).toBeVisible()

    const undoResponsePromise = page.waitForResponse(
      (res) => res.request().method() === 'POST' && res.url().includes('/undo'),
      { timeout: 15_000 },
    )
    await confirmUndoButton.click()
    const undoResponse = await undoResponsePromise
    expect(undoResponse.ok()).toBeTruthy()

    await expect(page.getByText(deFinance.bankReconciliation.toast.undone)).toBeVisible()
    await expect(matchedOption).toHaveCount(0)
    await testInfo.attach('bank-reconciliation-cmdk-undone-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    const issuedRes = await request.get(`${scenario.apiBase}/sales/invoices/${scenario.invoiceId}`, {
      headers: scenario.headers,
    })
    expect(issuedRes.ok()).toBeTruthy()
    const restoredInvoice = (await issuedRes.json()) as { status: string }
    expect(restoredInvoice.status).toBe('ISSUED')
  })
})

test.describe('Bank reconciliation free-form invoice reference (AUT-1318)', () => {
  test('Re.Nr. with slash separators still suggests the invoice with reason Rechnung', async ({
    page,
    request,
  }, testInfo) => {
    const fixture = loadE2eFullstackFixture()
    const scenario = await seedBankReconciliationScenario(request, fixture, {
      referenceText: (invoiceNumber) => `Re.Nr. ${invoiceNumber.replace(/^[A-Za-z]+-/, '').replace('-', '/')} Service`,
    })

    await gotoWithReadySession(page, '/finance/bank-reconciliation')
    await page.getByRole('option', { name: /Max Muster.*Re\.Nr\./ }).click()
    await expect(
      page.getByText(
        deFinance.bankReconciliation.reasons.INVOICE_NO_IN_REFERENCE.replace('{{value}}', scenario.invoiceNumber),
      ),
    ).toBeVisible()
    await testInfo.attach('bank-reconciliation-free-form-reference-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('Bank reconciliation partial allocation hint (AUT-2302)', () => {
  test('after confirming only the first of two named invoices, no overpayment notice shows for it', async ({
    page,
    request,
  }, testInfo) => {
    const fixture = loadE2eFullstackFixture()
    const scenario = await seedBankReconciliationScenario(request, fixture, { secondInvoice: true })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('response', (response) => {
      if (response.url().includes('/api/bank-reconciliation') && response.status() >= 400) {
        errors.push(`${response.status()} ${response.url()}`)
      }
    })

    const confirmRes = await request.post(
      `${scenario.apiBase}/bank-reconciliation/transactions/${scenario.transactionId}/confirm`,
      {
        headers: scenario.headers,
        data: {
          expectedVersion: 1,
          allocations: [{ invoiceId: scenario.invoiceId, amount: scenario.invoiceTotalGross }],
        },
      },
    )
    expect(confirmRes.ok(), `POST /confirm failed: ${confirmRes.status()} ${await confirmRes.text()}`).toBeTruthy()

    await gotoWithReadySession(page, `/finance/bank-reconciliation?q=${encodeURIComponent(scenario.invoiceNumber)}`)
    await page.locator(`[data-row-id="${scenario.transactionId}"]`).click()
    await expect(page.getByText(scenario.secondInvoiceNumber!).first()).toBeVisible()
    await expect(page.locator('[data-referenced-invoices]')).toHaveCount(0)
    await expect(page.locator(`[data-referenced-invoice="${scenario.invoiceNumber}"]`)).toHaveCount(0)
    // Show the allocated invoice row and the space below it, where the notice would render.
    const allocatedRow = page.getByText(scenario.invoiceNumber, { exact: true }).last()
    await expect(allocatedRow).toBeVisible()
    await allocatedRow.evaluate((node) => node.scrollIntoView({ block: 'center' }))
    await testInfo.attach('bank-reconciliation-partial-no-overpayment-hint-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
})

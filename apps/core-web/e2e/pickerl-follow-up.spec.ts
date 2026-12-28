import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockListResponse } from './utils/mock-factories'

type ContactBody = { note?: string; follow_up_on?: string; outcome?: string }

const ROW = {
  id: 'v-follow-up',
  make: 'Audi',
  model: 'A4',
  plate: 'W-PK05',
  customer: { first_name: 'Anna', last_name: 'Telefon', phone: '+43660111222', type: 'PRIVATE' },
  pickerl_due: { status: 'OVERDUE', due_month: '2026-01', warnings: [] },
  phone_consent_allowed: true,
  last_contacted_at: null,
  last_contact_channel: null,
  last_contact_by: null,
  last_contact_note: null,
  follow_up_on: null,
}

async function chooseResult(page: Page) {
  await page.getByRole('dialog').getByRole('combobox', { name: 'Ergebnis' }).click()
  await page.getByRole('option', { name: 'Erreicht', exact: true }).click()
}

type ContactHistory = { data: Array<Record<string, unknown>>; open_follow_up_on: string | null }

/** Mocks the list (honouring `followUp=due` like the API: day <= today), the contact history and the contact POST. */
async function mockPickerl(page: Page, opts: { today: string; postStatus?: number; history?: ContactHistory }) {
  const state = { today: opts.today, row: { ...ROW } as Record<string, unknown>, bodies: [] as ContactBody[], followUpParams: [] as Array<string | null> }
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/export')) return route.continue()
    // The "vehicles without Pickerl data" hint asks for its own count: it is not part of the list under test.
    if (url.searchParams.get('status') === 'UNKNOWN') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([], 0)) })
    }
    const followUp = url.searchParams.get('followUp')
    state.followUpParams.push(followUp)
    const followUpOn = state.row.follow_up_on as string | null
    const rows = followUp === 'due' && !(followUpOn && followUpOn <= state.today) ? [] : [state.row]
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse(rows, rows.length)) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/v-follow-up/pickerl-contacts'), async (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json: opts.history ?? { data: [], open_follow_up_on: null } })
    }
    const body = route.request().postDataJSON() as ContactBody
    state.bodies.push(body)
    if (opts.postStatus && opts.postStatus >= 400) {
      return route.fulfill({
        status: opts.postStatus,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'PICKERL_FOLLOW_UP_IN_PAST', message: 'The follow-up date must be a valid date from today on.' }),
      })
    }
    state.row = {
      ...state.row,
      last_contacted_at: '2026-12-09T09:00:00.000Z',
      last_contact_channel: 'PHONE',
      last_contact_by: 'Max Berater',
      last_contact_note: body.note ?? null,
      follow_up_on: body.follow_up_on ?? null,
    }
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'log-1', phone_consent_allowed: true }) })
  })
  return state
}

for (const viewport of [
  { name: 'desktop', width: 1280, height: 800 },
  { name: '375', width: 375, height: 800 },
]) {
  test.describe(`Pickerl contact note and follow-up (${viewport.name})`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
    })

    test('records note and follow-up tomorrow, shows both in the row, filter "Wiedervorlage fällig" on the next day', async ({ page }, testInfo) => {
      // 09.12.2026 10:00 Vienna; the follow-up is 10.12.2026.
      await page.clock.setFixedTime(new Date('2026-12-09T09:00:00Z'))
      const state = await mockPickerl(page, { today: '2026-12-09' })
      await page.goto('/vehicles/pickerl-due')
      await page.waitForLoadState('networkidle')

      await page.getByRole('button', { name: 'Kontakt erfassen' }).first().click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await chooseResult(page)
      await page.getByLabel('Notiz').fill('  Kunde ruft nach dem Urlaub zurück  ')
      await page.getByTestId('pickerl-follow-up-tomorrow').click()
      await expect(page.getByLabel('Wiedervorlage am')).toHaveValue('10.12.2026')
      await testInfo.attach(`pickerl-contact-dialog-note-follow-up-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: 'Speichern' }).click()
      await expect(page.getByRole('dialog')).toBeHidden()
      expect(state.bodies).toEqual([{ channel: 'PHONE', outcome: 'REACHED', note: 'Kunde ruft nach dem Urlaub zurück', follow_up_on: '2026-12-10' }])
      await expect(page.getByTestId('pickerl-contact-note').first()).toHaveText('Kunde ruft nach dem Urlaub zurück')
      await expect(page.getByTestId('pickerl-contact-follow-up').first()).toHaveText('Wiedervorlage 10.12.2026')
      // The success toast would cover the card at 375px: wait until it is gone, then bring the row into view.
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
      await page.getByTestId('pickerl-contact-follow-up').first().scrollIntoViewIfNeeded()
      await testInfo.attach(`pickerl-contact-row-note-follow-up-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })

      // Today: not due yet.
      await page.getByRole('combobox', { name: 'Wiedervorlage filtern' }).click()
      await page.getByRole('option', { name: 'Wiedervorlage fällig' }).click()
      await expect.poll(() => state.followUpParams.at(-1)).toBe('due')
      await expect(page.getByText('W-PK05')).toHaveCount(0)

      // Next day: the case is due. The filter lives in the URL (written after a debounce), so open it directly.
      state.today = '2026-12-10'
      await page.clock.setFixedTime(new Date('2026-12-10T09:00:00Z'))
      await page.goto('/vehicles/pickerl-due?filter_followUp=due')
      await page.waitForLoadState('networkidle')
      expect(state.followUpParams.at(-1)).toBe('due')
      await expect(page.getByRole('combobox', { name: 'Wiedervorlage filtern' })).toContainText('Wiedervorlage fällig')
      await expect(page.getByText('W-PK05').first()).toBeVisible()
      await expect(page.getByTestId('pickerl-contact-follow-up').first()).toBeVisible()
      await testInfo.attach(`pickerl-follow-up-filter-due-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    if (viewport.name === '375') {
      test('WHEN the dialog is opened for a contacted vehicle THEN history and open follow-up fit at 375 px', async ({ page }, testInfo) => {
        // The smoke run has no API behind it, so calls of the app shell that are not mocked answer 502:
        // only the contact calls count, and the browser's own "Failed to load resource" lines are left out.
        const problems: string[] = []
        page.on('console', (message) => {
          if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text()}`)
        })
        page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
        page.on('response', (response) => {
          if (response.status() >= 400 && response.url().includes('/pickerl')) problems.push(`${response.status()}: ${response.url()}`)
        })
        await page.clock.setFixedTime(new Date('2026-12-09T09:00:00Z'))
        const entry = {
          id: 'log-1',
          contacted_at: '2026-12-01T09:00:00.000Z',
          channel: 'PHONE',
          outcome: 'APPOINTMENT_BOOKED',
          note: 'Kommt am 8.1.',
          follow_up_on: '2026-12-15',
          actor_name: 'Max Berater',
        }
        await mockPickerl(page, { today: '2026-12-09', history: { data: [entry], open_follow_up_on: '2026-12-15' } })
        await page.goto('/vehicles/pickerl-due')
        await page.getByRole('button', { name: 'Kontakt erfassen' }).first().click()
        await expect(page.getByLabel('Wiedervorlage am')).toHaveValue('15.12.2026')
        const history = page.getByRole('region', { name: 'Verlauf' })
        await history.scrollIntoViewIfNeeded()
        await expect(history).toContainText('Kommt am 8.1.')
        await expect(page.getByRole('button', { name: 'Speichern' })).toBeInViewport()
        expect(await history.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
        await testInfo.attach('pickerl-contact-dialog-history-de-375', { body: await page.screenshot(), contentType: 'image/png' })
        expect(problems).toEqual([])
      })
    }

    if (viewport.name !== '375') {
      test('contact without note and follow-up sends neither and shows no empty extras (empty state)', async ({ page }, testInfo) => {
        await page.clock.setFixedTime(new Date('2026-12-09T09:00:00Z'))
        const state = await mockPickerl(page, { today: '2026-12-09' })
        await page.goto('/vehicles/pickerl-due')
        await page.waitForLoadState('networkidle')
        await page.getByRole('button', { name: 'Kontakt erfassen' }).first().click()
        await chooseResult(page)
        await page.getByLabel('Notiz').fill('   ')
        await page.getByRole('button', { name: 'Speichern' }).click()
        await expect(page.getByRole('dialog')).toBeHidden()
        expect(state.bodies).toEqual([{ channel: 'PHONE', outcome: 'REACHED' }])
        await expect(page.getByTestId('pickerl-contact-note')).toHaveCount(0)
        await expect(page.getByTestId('pickerl-contact-follow-up')).toHaveCount(0)
        await testInfo.attach(`pickerl-contact-no-note-no-follow-up-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }

    if (viewport.name !== '375') {
      test('API rejection of the follow-up keeps the dialog open and shows the error', async ({ page }, testInfo) => {
        await page.clock.setFixedTime(new Date('2026-12-09T09:00:00Z'))
        await mockPickerl(page, { today: '2026-12-09', postStatus: 400 })
        await page.goto('/vehicles/pickerl-due')
        await page.waitForLoadState('networkidle')
        await page.getByRole('button', { name: 'Kontakt erfassen' }).first().click()
        await chooseResult(page)
        await page.getByTestId('pickerl-follow-up-week').click()
        await page.getByRole('button', { name: 'Speichern' }).click()
        await expect(page.getByText('Das Wiedervorlage-Datum muss ein gültiges Datum ab heute sein.')).toBeVisible()
        await expect(page.getByRole('dialog')).toBeVisible()
        await testInfo.attach(`pickerl-contact-follow-up-error-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }
  })
}

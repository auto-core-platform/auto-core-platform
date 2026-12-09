import { expect, test, type Locator, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import customersDe from '../../../locales/de/customers.json' with { type: 'json' }
import vehiclesDe from '../../../locales/de/vehicles.json' with { type: 'json' }
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }
import settingsDe from '../../../locales/de/settings.json' with { type: 'json' }
import commonDe from '../../../locales/de/common.json' with { type: 'json' }
import { WorkshopPOM } from './pom/WorkshopPOM'
import { createMockFinanceSettings, createMockListResponse } from './utils/mock-factories'

/**
 * AUT-1163: DialogContent rendered its close X before its children, so Radix moved the initial focus
 * onto that button and the first keystrokes after opening a dialog were lost.
 */

const json = (body: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(body),
})

async function mockList(page: Page, path: string) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill(json(createMockListResponse([])))
  })
}

type DialogCase = {
  name: string
  slug: string
  /** The field that must hold the initial focus, so typing works without clicking first. */
  field: (page: Page) => Locator
  open: (page: Page) => Promise<void>
  text: string
}

const CASES: DialogCase[] = [
  {
    name: 'customer',
    slug: 'customer',
    field: (page) => page.getByRole('dialog').getByLabel(customersDe.detail.fieldLabels.first_name),
    open: async (page) => {
      await mockList(page, '/api/customers')
      const corePage = new AutoCorePage(page, customersDe.list.addCustomer)
      await corePage.navigate('/customers')
      await corePage.createButton.click()
    },
    text: 'Huber',
  },
  {
    name: 'vehicle',
    slug: 'vehicle',
    field: (page) => page.getByRole('dialog').getByLabel(vehiclesDe.dialog.plate),
    open: async (page) => {
      await mockList(page, '/api/vehicles')
      const corePage = new AutoCorePage(page, vehiclesDe.list.addVehicle)
      await corePage.navigate('/vehicles')
      await corePage.createButton.click()
    },
    text: 'VW',
  },
  {
    name: 'work order',
    slug: 'work-order',
    field: (page) =>
      page.getByRole('dialog').getByPlaceholder(workshopDe.orderIntake.searchPlaceholder),
    open: async (page) => {
      await mockList(page, '/api/workshop/orders')
      await new AutoCorePage(page, workshopDe.orders.list.newOrder).navigate('/workshop/orders')
      await page.getByRole('button', { name: workshopDe.orders.list.newOrder, exact: true }).click()
    },
    text: 'Huber',
  },
  {
    name: 'team member invite',
    slug: 'team-invite',
    field: (page) =>
      page.getByRole('dialog').getByPlaceholder(settingsDe.team.inviteDialog.emailPlaceholder),
    open: async (page) => {
      await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
        route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, pageCount: 1 } })),
      )
      await new AutoCorePage(page, '').navigate('/settings?tab=team')
      await page.getByRole('button', { name: settingsDe.team.inviteButton, exact: true }).click()
    },
    text: 'huber@werkstatt.example',
  },
  {
    name: 'fitment search',
    slug: 'fitment-search',
    field: (page) => page.getByTestId('fitment-search-input-parts'),
    open: async (page) => {
      const workshop = new WorkshopPOM(page)
      await workshop.mockOrderDetails('WS-FOCUS-001', { make: 'Skoda', model: 'Octavia' })
      await workshop.gotoOrder('WS-FOCUS-001')
      await workshop.openTask('General Inspection')
      await page.getByTestId('open-fitment-search-button').first().click()
    },
    text: 'Bremse',
  },
]

for (const width of [375, 1280]) {
  test.describe(`Initial focus in create dialogs at ${width}px (AUT-1163)`, () => {
    test.use({ viewport: { width, height: 812 } })

    for (const { name, slug, field, open, text } of CASES) {
      test(`typing right after opening the ${name} dialog reaches the first input`, async ({ page }, testInfo) => {
        await open(page)
        const input = field(page)
        await expect(input, `${name}: focus must start in the first input, not the close X`).toBeFocused()

        await page.keyboard.type(text)

        await expect(input, `${name}: the typed text was lost`).toHaveValue(text)
        await testInfo.attach(`aut-1163-${slug}-dialog-focus-de-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })
    }
  })
}

for (const width of [375, 1280]) {
  test.describe(`Dialog tab order and confirm focus at ${width}px (AUT-1163)`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('tabs from the first field to the close control and keeps focus in the dialog', async ({ page }, testInfo) => {
      const invite = CASES.find((entry) => entry.slug === 'team-invite')
      if (!invite) throw new Error('team invite case is missing')
      await invite.open(page)

      const dialog = page.getByRole('dialog')
      const firstField = invite.field(page)
      const close = dialog.getByRole('button', { name: commonDe.actions.close })
      await expect(firstField).toBeFocused()
      await expect(close).not.toBeFocused()

      let reachedClose = false
      for (let step = 0; step < 8; step += 1) {
        await page.keyboard.press('Tab')
        await expect(dialog).toBeVisible()
        expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true)
        if (await close.evaluate((node) => node === document.activeElement)) {
          reachedClose = true
          break
        }
      }
      expect(reachedClose, 'the close control must come after the fields').toBe(true)
      await expect(close).toBeFocused()
      await close.scrollIntoViewIfNeeded()
      await expect(close).toBeInViewport()
      await testInfo.attach(`aut-1163-dialog-tab-close-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.keyboard.press('Tab')
      expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true)
      await expect(close).not.toBeFocused()
    })

    test('opens a confirm dialog on Cancel, not the destructive action', async ({ page }, testInfo) => {
      const currentSettings = createMockFinanceSettings({ lock_date: null })
      await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(currentSettings),
        })
      })

      await new AutoCorePage(page, '').navigate('/settings/finance')
      await page.getByRole('textbox', { name: settingsDe.finance.fiscal.lockDate }).fill('31.10.2026')
      await page.getByRole('button', { name: settingsDe.finance.saveChanges }).click()

      const dialog = page.getByRole('alertdialog')
      const cancel = dialog.getByRole('button', { name: commonDe.actions.cancel })
      const confirm = dialog.getByRole('button', { name: settingsDe.finance.lockDialog.confirm })
      await expect(dialog).toBeVisible()
      await expect(cancel).toBeFocused()
      await expect(confirm).not.toBeFocused()
      await expect(cancel).toBeInViewport()
      await testInfo.attach(`aut-1163-confirm-cancel-focus-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(currentSettings.lock_date).toBeNull()
    })
  })
}

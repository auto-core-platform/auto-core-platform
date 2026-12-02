import { expect, test, type Locator, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import customersDe from '../../../locales/de/customers.json' with { type: 'json' }
import vehiclesDe from '../../../locales/de/vehicles.json' with { type: 'json' }
import workshopDe from '../../../locales/de/workshop.json' with { type: 'json' }
import settingsDe from '../../../locales/de/settings.json' with { type: 'json' }
import { createMockListResponse } from './utils/mock-factories'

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
    field: (page) => page.getByRole('dialog').getByLabel(vehiclesDe.dialog.make),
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

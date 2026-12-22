import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCommonSettingsApi } from './utils/settings-api-mocks'
import { createMockFinanceSettings } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import enCommon from '../../../locales/en/common.json' with { type: 'json' }
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import enSettings from '../../../locales/en/settings.json' with { type: 'json' }

/** AUT-3494: "1.200" is 1200 in money and whole-number fields. API mocked, keyboard input. */

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const NOTATIONS = [
  ['1.200', 1200, '1.200,00'],
  ['1200', 1200, '1.200,00'],
  ['1.200,50', 1200.5, '1.200,50'],
  ['12,35', 12.35, '12,35'],
] as const

const UI = {
  de: { settings: deSettings, common: deCommon },
  en: { settings: enSettings, common: enCommon },
}
type Language = keyof typeof UI

type Body = Record<string, unknown>

async function prepare(page: Page, language: Language) {
  await page.addInitScript(
    ({ key, value }) => window.localStorage.setItem(key, value),
    { key: UI_LANGUAGE_STORAGE_KEY, value: language },
  )
  await mockCommonSettingsApi(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
}

/** Stateful rule API: a saved rule shows up in the list. */
async function openRules(page: Page, language: Language) {
  const posts: Body[] = []
  const rules: Body[] = []
  await prepare(page, language)
  await page.route(/\/api\/margin-rules(\/threshold|\/preview)?(\?.*)?$/, async (route) => {
    const request = route.request()
    const url = request.url()
    if (url.includes('/preview')) {
      posts.push(request.postDataJSON() as Body)
      return route.fulfill(json({ matched: false, cost: 1200 }, 201))
    }
    if (url.includes('threshold')) return route.fulfill(json({ thresholdPercent: 10 }))
    if (request.method() === 'POST') {
      const body = request.postDataJSON() as Body
      posts.push(body)
      rules.push({ ...body, id: `r${rules.length + 1}`, tenant_id: 't1', brand: null, revenue_group: null })
      return route.fulfill(json(rules.at(-1), 201))
    }
    return route.fulfill(json(rules))
  })
  await new AutoCorePage(page, '').navigate('/settings/margin-rules')
  return posts
}

async function openDialog(page: Page, language: Language) {
  const copy = UI[language].settings.marginRules
  await page.getByRole('button', { name: copy.createButton }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('#rule-name').pressSequentially('Standard')
  await dialog.locator('#rule-markup').pressSequentially('12.5')
  return dialog
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

for (const { language, width } of [
  { language: 'de', width: 375 },
  { language: 'en', width: 1280 },
] as const) {
  const copy = UI[language].settings.marginRules
  const errorCopy = UI[language].common.inputErrors

  test.describe(`AUT-3494 money fields (${language}, ${width}px)`, () => {
    test.use({ viewport: { width, height: 812 } })

    for (const [typed, sent, shown] of NOTATIONS) {
      test(`WHEN "${typed}" is typed as cost bound THEN ${sent} is saved and listed`, async ({ page }, testInfo) => {
        const errors = trackErrors(page)
        const posts = await openRules(page, language)
        const dialog = await openDialog(page, language)
        const max = dialog.locator('#rule-cost-max')
        await max.pressSequentially(typed)
        await max.press('Tab')
        await expect(max).toHaveValue(shown)
        const id = typed.replace(/\D/g, '-')
        await max.scrollIntoViewIfNeeded()
        await shot(page, testInfo, `aut-3494-cost-${id}-field-${language}-${width}`)
        await dialog.getByRole('button', { name: copy.form.create }).click()
        await expect(dialog).toBeHidden()
        expect(posts).toMatchObject([{ cost_max: sent, cost_min: null }])
        const cell = page.getByText(new RegExp(`€\\s${shown.replace('.', '\\.')}`)).first()
        await cell.scrollIntoViewIfNeeded()
        await expect(cell).toBeVisible()
        await shot(page, testInfo, `aut-3494-cost-${id}-list-${language}-${width}`)
        expect(errors).toEqual([])
      })
    }

    test('WHEN priority "1.200" is typed THEN 1200 is saved', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const posts = await openRules(page, language)
      const dialog = await openDialog(page, language)
      const priority = dialog.locator('#rule-priority')
      await priority.fill('')
      await priority.pressSequentially('1.200')
      await priority.press('Tab')
      await expect(priority).toHaveValue('1200')
      await shot(page, testInfo, `aut-3494-priority-${language}-${width}`)
      await dialog.getByRole('button', { name: copy.form.create }).click()
      await expect(dialog).toBeHidden()
      expect(posts).toMatchObject([{ priority: 1200 }])
      expect(errors).toEqual([])
    })

    test('WHEN the text is unreadable THEN the fields are flagged and nothing is sent', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const posts = await openRules(page, language)
      const dialog = await openDialog(page, language)
      await dialog.locator('#rule-cost-max').pressSequentially('12,345')
      await dialog.locator('#rule-cost-max').press('Enter')
      await expect(dialog.getByRole('alert')).toHaveText(errorCopy.amount)
      await expect(dialog.locator('#rule-cost-max')).toHaveAttribute('aria-invalid', 'true')
      await dialog.getByRole('alert').scrollIntoViewIfNeeded()
      await shot(page, testInfo, `aut-3494-cost-invalid-${language}-${width}`)
      await dialog.locator('#rule-cost-max').fill('')
      await dialog.locator('#rule-priority').fill('1,5')
      await dialog.locator('#rule-priority').press('Enter')
      await expect(dialog.getByRole('alert')).toHaveText(errorCopy.integer)
      await dialog.getByRole('alert').scrollIntoViewIfNeeded()
      await shot(page, testInfo, `aut-3494-priority-invalid-${language}-${width}`)
      expect(posts).toHaveLength(0)
      expect(errors).toEqual([])
    })

    test('WHEN the preview gets "1.200" THEN 1200 is calculated', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const posts = await openRules(page, language)
      const cost = page.locator('#preview-cost')
      await cost.pressSequentially('1.200')
      await cost.press('Tab')
      await expect(cost).toHaveValue('1.200,00')
      await page.getByRole('button', { name: copy.preview.submit }).click()
      const result = page.getByRole('status', { name: copy.preview.resultLabel })
      await expect(result).toBeVisible()
      // Centred, so the result is not behind the bottom bar of the phone layout.
      await result.evaluate((element) => element.scrollIntoView({ block: 'center' }))
      expect(posts).toEqual([{ cost: 1200 }])
      await shot(page, testInfo, `aut-3494-preview-${language}-${width}`)
      expect(errors).toEqual([])
    })

    test('WHEN next invoice number "1.200" is saved THEN 1200 is sent', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const patches: Body[] = []
      let settings = createMockFinanceSettings({ next_invoice_number: 11 })
      await prepare(page, language)
      await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), async (route) => {
        if (route.request().method() === 'PATCH') {
          const body = route.request().postDataJSON() as Body
          patches.push(body)
          settings = { ...settings, ...body }
        }
        await route.fulfill(json(settings))
      })
      await new AutoCorePage(page, '').navigate('/settings/finance')
      const finance = UI[language].settings.finance
      const next = page.getByLabel(finance.invoicing.nextNumber)
      await expect(next).toHaveValue('11')
      await next.fill('')
      await next.pressSequentially('1.200')
      await next.press('Tab')
      await expect(next).toHaveValue('1200')
      await page.getByRole('button', { name: finance.saveChanges }).click()
      // A jump over 100 numbers is confirmed first; the dialog names the number as it was read.
      const jump = page.getByRole('alertdialog')
      await expect(jump).toContainText(finance.jumpDialog.change.replace('{{from}}', '11').replace('{{to}}', '1200'))
      await jump.getByRole('button', { name: finance.jumpDialog.confirm }).click()
      await expect(page.getByText(finance.toast.updated)).toBeVisible()
      expect(patches).toMatchObject([{ next_invoice_number: 1200 }])
      await next.scrollIntoViewIfNeeded()
      await shot(page, testInfo, `aut-3494-next-number-${language}-${width}`)
      expect(errors).toEqual([])
    })
  })
}

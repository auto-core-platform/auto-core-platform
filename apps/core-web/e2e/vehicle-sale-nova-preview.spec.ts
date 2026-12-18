import { expect, test } from '@playwright/test'
import { mockNovaSaleVehicle, novaSaleUrl } from './helpers/vehicle-sale-nova-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import enVehicles from '../../../locales/en/vehicles.json' with { type: 'json' }

const LOCALES = [
  { language: 'de', copy: deVehicles.novaPreview, jargon: ['Vorschau-Modus', 'EU-M1-Gebrauchtimport 2024'] },
  { language: 'en', copy: enVehicles.novaPreview, jargon: ['Preview mode', 'EU M1 used import 2024'] },
] as const

test.describe('NoVA preview in the vehicle sale context (AUT-2488)', () => {
  for (const { language, copy, jargon } of LOCALES) for (const width of [375, 1280]) {
    test(`WHEN an import vehicle is opened in the sale context THEN the NoVA preview is available in plain language (${language} ${width})`, async ({ page }, testInfo) => {
      await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language)
      await page.setViewportSize({ width, height: 900 })
      await mockNovaSaleVehicle(page)
      await page.goto(novaSaleUrl)

      const panel = page.getByRole('region', { name: copy.title })
      await expect(panel).toBeVisible()
      await expect(panel.getByText(copy.previewMode, { exact: true })).toBeVisible()
      await expect(panel.getByRole('radio', { name: copy.modeStandard })).toBeVisible()
      await expect(panel.getByRole('radio', { name: copy.modeEuUsedM1 })).toBeVisible()
      for (const text of jargon) await expect(page.getByText(text)).toHaveCount(0)
      await expectNoPageScroll(page)
      await panel.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-2488-sale-nova-preview-plain-${language}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})

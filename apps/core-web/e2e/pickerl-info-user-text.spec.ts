import { expect, test, type Page } from '@playwright/test'
import { mockPickerlVehicleDetail, pickerlSectionInView } from './helpers/pickerl-vehicle-detail-mocks'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import enVehicles from '../../../locales/en/vehicles.json' with { type: 'json' }

const VEHICLE_ID = 'veh-pickerl-user-text-1'

const LOCALES = [
  { language: 'de', copy: deVehicles },
  { language: 'en', copy: enVehicles },
] as const

const DEVELOPER_TEXT = /\bM1\b|\bRIS\b|\bWKO\b|engine/i

const DEVELOPER_WARNINGS = [
  { code: 'VEHICLE_CLASS_ASSUMED_M1', message: 'Vehicle class is not stored; §57a computation assumes ordinary M1 (Pkw) intervals.' },
  { code: 'WKO_GUIDANCE_NOT_RIS_VERIFIED', message: 'Interval and tolerance tables follow WKO guidance pages; they are not individually cross-checked against RIS §57a in this engine.' },
]

async function openVehicle(page: Page, language: 'de' | 'en', width: number, extraWarnings: Array<{ code: string; message: string }>, dueMonth = '2027-03') {
  await page.setViewportSize({ width, height: 900 })
  await mockPickerlVehicleDetail(page, {
    vehicleId: VEHICLE_ID,
    locale: language,
    firstRegistrationDate: '2018-03-01',
    pickerlDue: {
      due_month: dueMonth,
      status: 'OK',
      rule_id: 'm1-legacy-pre-2027',
      warnings: [...DEVELOPER_WARNINGS, ...extraWarnings],
      last_inspected_on: null,
    },
  })
  await page.goto(`/vehicles/${VEHICLE_ID}`)
  await page.waitForLoadState('networkidle')
  return pickerlSectionInView(page)
}

test.describe('Pickerl info icon shows no developer text (AUT-2487)', () => {
  for (const { language, copy } of LOCALES) for (const width of [375, 1280]) {
    test(`WHEN the vehicle class is not stored and nothing else needs action THEN there is no Pickerl info icon (${language} ${width})`, async ({ page }, testInfo) => {
      const section = await openVehicle(page, language, width, [])

      await expect(section.getByTestId('pickerl-due-month')).toBeVisible()
      await expect(page.getByRole('button', { name: copy.pickerlSection.warningsInfoAria })).toHaveCount(0)
      expect(await section.innerText()).not.toMatch(DEVELOPER_TEXT)
      await testInfo.attach(`aut-2487-pickerl-no-info-icon-${language}-${width}`, {
        body: await section.screenshot(),
        contentType: 'image/png',
      })
    })

    test(`WHEN the Pickerl info icon is opened THEN its text has no M1, RIS, WKO or engine wording (${language} ${width})`, async ({ page }, testInfo) => {
      const section = await openVehicle(page, language, width, [
        { code: 'TRANSITION_2027_TOLERANCE', message: '2027 transition: legacy tolerance.' },
      ])

      await section.getByRole('button', { name: copy.pickerlSection.warningsInfoAria }).click()
      const popover = page.getByRole('dialog').or(page.locator('[data-radix-popper-content-wrapper]')).first()
      await expect(popover).toBeVisible()
      await expect(popover).toContainText(copy.pickerlSection.warnings.TRANSITION_2027_TOLERANCE)
      expect(await popover.innerText()).not.toMatch(DEVELOPER_TEXT)
      await testInfo.attach(`aut-2487-pickerl-info-user-text-${language}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})

/** AUT-4238: the server leaves the hint out when an Austauschplakette gains nothing; the popover follows. */
test.describe('Austauschplakette hint in the vehicle file (AUT-4238)', () => {
  const transition = { code: 'TRANSITION_2027_TOLERANCE', message: '2027 transition: legacy tolerance.' }
  const exchange = { code: 'AUSTAUSCHPLAKETTE_NOT_TRACKED', message: 'Austauschplakette punching hint: 2028-09.' }
  // "hidden" is example 3 of the ticket: a car from 2010 stays yearly, due 10/2027.
  const cases = [
    { name: 'hidden', warnings: [transition], dueMonth: '2027-10', hints: 0 },
    { name: 'shown', warnings: [transition, exchange], dueMonth: '2027-09', hints: 1 },
  ]

  for (const { language, copy } of LOCALES) for (const width of [375, 1280]) for (const { name, warnings, dueMonth, hints } of cases) {
    test(`WHEN the Austauschplakette hint is ${name} THEN the Pickerl info follows (${language} ${width})`, async ({ page }, testInfo) => {
      const section = await openVehicle(page, language, width, warnings, dueMonth)
      const hint = copy.pickerlSection.warnings.AUSTAUSCHPLAKETTE_NOT_TRACKED.replace('{{month}}', '09/2028')

      await section.getByRole('button', { name: copy.pickerlSection.warningsInfoAria }).click()
      const popover = page.getByRole('dialog').or(page.locator('[data-radix-popper-content-wrapper]')).first()
      await expect(popover).toContainText(copy.pickerlSection.warnings.TRANSITION_2027_TOLERANCE)
      await expect(popover.getByText(hint)).toHaveCount(hints)
      await expect(popover.getByRole('listitem')).toHaveCount(warnings.length)
      await testInfo.attach(`pickerl-exchange-hint-${name}-${language}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})

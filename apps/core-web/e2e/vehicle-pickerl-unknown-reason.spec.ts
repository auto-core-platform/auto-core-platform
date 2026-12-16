import { expect, test, type Page } from '@playwright/test'
import { mockPickerlVehicleDetail, pickerlSectionInView } from './helpers/pickerl-vehicle-detail-mocks'
import { DE_VEHICLES } from './helpers/de-vehicles'

const VEHICLE_ID = 'veh-pickerl-unknown-1'

const FIRST_REGISTRATION_WARNING = {
  code: 'FIRST_REGISTRATION_MISSING',
  message: 'First registration missing and no inspection recorded — due date cannot be calculated.',
}

function mockVehicle(page: Page, pickerlDue: unknown, inspections: unknown[]) {
  return mockPickerlVehicleDetail(page, { vehicleId: VEHICLE_ID, pickerlDue, inspections })
}

test.describe('AUT-1267: Pickerl ohne Erstzulassung', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN neither Erstzulassung nor inspection exist THEN Unbekannt shows the reason', async ({ page }, testInfo) => {
    await mockVehicle(
      page,
      {
        due_month: null,
        status: 'UNKNOWN',
        rule_id: 'm1-legacy-pre-2027',
        warnings: [FIRST_REGISTRATION_WARNING],
      },
      [],
    )

    await page.goto(`/vehicles/${VEHICLE_ID}`)
    await page.waitForLoadState('networkidle')

    const section = await pickerlSectionInView(page)
    await expect(section.getByText('Unbekannt', { exact: true })).toHaveCount(1)
    await expect(section.getByTestId('pickerl-due-month')).toHaveCount(0)
    await expect(section.getByText(DE_VEHICLES.pickerlSection.dueLabel)).toHaveCount(0)
    await expect(section.getByText(DE_VEHICLES.pickerlSection.missingFirstRegistration)).toBeVisible()
    await expect(page.getByRole('button', { name: DE_VEHICLES.pickerlSection.warningsInfoAria })).toHaveCount(0)
    await testInfo.attach('pickerl-unknown-first-registration-missing-de-375', {
      body: await section.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-2449: WHEN no inspection is recorded THEN Unbekannt and the reason each appear once, with no Fällig line and no info-icon repeat', async ({ page }, testInfo) => {
    await mockVehicle(
      page,
      {
        due_month: null,
        status: 'UNKNOWN',
        rule_id: 'm1-legacy-pre-2027',
        warnings: [{ code: 'NO_INSPECTION_RECORDS', message: 'No inspection records.' }],
      },
      [],
    )

    await page.goto(`/vehicles/${VEHICLE_ID}`)
    await page.waitForLoadState('networkidle')

    const section = await pickerlSectionInView(page)
    await expect(section.getByText('Unbekannt', { exact: true })).toHaveCount(1)
    await expect(section.getByText(DE_VEHICLES.pickerlSection.noInspectionRecorded)).toHaveCount(1)
    await expect(section.getByText(DE_VEHICLES.pickerlSection.dueLabel)).toHaveCount(0)
    await expect(page.getByRole('button', { name: DE_VEHICLES.pickerlSection.warningsInfoAria })).toHaveCount(0)
    await testInfo.attach('pickerl-unknown-no-inspection-single-de-375', {
      body: await section.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-2449: WHEN a Pickerl is recorded THEN the due month shows once, without Plakette, empty Prüfstelle or Manuell', async ({ page }, testInfo) => {
    await mockVehicle(
      page,
      { due_month: '2027-12', status: 'OK', rule_id: 'm1-legacy-pre-2027', warnings: [] },
      [
        {
          id: 'rec-2',
          inspected_on: '2026-12-01',
          plaketten_valid_until_year: 2027,
          plaketten_valid_until_month: 12,
          source: 'MANUAL',
          station_name: null,
        },
      ],
    )

    await page.goto(`/vehicles/${VEHICLE_ID}`)
    await page.waitForLoadState('networkidle')

    const section = await pickerlSectionInView(page)
    await expect(section.getByText('12/2027')).toHaveCount(1)
    await expect(section.getByText(`${DE_VEHICLES.pickerlSection.columns.sticker}:`)).toHaveCount(0)
    await expect(section.getByText(`${DE_VEHICLES.pickerlSection.columns.station}:`)).toHaveCount(0)
    await expect(section.getByText('Manuell')).toHaveCount(0)
    await testInfo.attach('pickerl-recorded-single-date-de-375', {
      body: await section.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN an inspection exists without Erstzulassung THEN the due month is shown', async ({ page }, testInfo) => {
    await mockVehicle(
      page,
      {
        due_month: '2027-05',
        status: 'OK',
        rule_id: 'm1-legacy-pre-2027',
        warnings: [],
      },
      [
        {
          id: 'rec-1',
          inspected_on: '2026-05-10',
          plaketten_valid_until_year: 2027,
          plaketten_valid_until_month: 5,
          source: 'MANUAL',
          station_name: null,
        },
      ],
    )

    await page.goto(`/vehicles/${VEHICLE_ID}`)
    await page.waitForLoadState('networkidle')

    const section = await pickerlSectionInView(page)
    await expect(section.getByTestId('pickerl-due-month')).toHaveText('05/2027')
    await expect(section.getByText(DE_VEHICLES.pickerlSection.missingFirstRegistration)).toHaveCount(0)
    await testInfo.attach('pickerl-due-from-inspection-without-first-registration-de-375', {
      body: await section.screenshot(),
      contentType: 'image/png',
    })
  })
})

import type { Page } from '@playwright/test'
import deVehicles from '../../../../locales/de/vehicles.json' with { type: 'json' }

const SM_BREAKPOINT = 640

/** Below sm the vehicle detail keeps only the primary action as a button; the others sit in the "..." menu (AUT-2492). */
export async function openVehicleDetailAction(page: Page, name: string) {
  const width = page.viewportSize()?.width ?? SM_BREAKPOINT
  if (width >= SM_BREAKPOINT) {
    await page.getByRole('button', { name }).first().click()
    return
  }
  await page.getByRole('button', { name: deVehicles.detail.moreActions }).click()
  await page.getByRole('menuitem', { name }).click()
}

export const openVehicleServiceOrder = (page: Page) => openVehicleDetailAction(page, deVehicles.detail.serviceOrder)

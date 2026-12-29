import type { Page } from '@playwright/test'
import deCommon from '../../../../locales/de/common.json' with { type: 'json' }

/** Opens the "…" menu of the workshop order list: saved views, dashboard, CSV export and columns (AUT-4033). */
export async function openListMenu(page: Page) {
  const trigger = page.getByTestId('data-table-toolbar-actions').getByRole('button', { name: deCommon.peek.moreActions })
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click()
}

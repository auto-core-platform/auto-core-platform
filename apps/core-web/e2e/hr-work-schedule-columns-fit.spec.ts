import { test, expect, type Page } from '@playwright/test'
import { openSchedule, standard } from './fixtures/hr-work-schedule'

/**
 * AUT-1414: the weekly schedule table (detail and "Neue Version") fits the employee panel without horizontal scroll
 * and without clipped time/break fields at 1440, 768 and 390 px.
 */
async function scheduleFit(page: Page) {
  return page.getByTestId('work-schedule-editor').getByRole('table').first().evaluate((table) => {
    const container = table.parentElement as HTMLElement
    const cell = table.querySelector('tbody tr:first-child td:last-child') as HTMLElement
    // scrollWidth ignores placeholder text, so measure the placeholder with the input's own font.
    const probe = document.createElement('span')
    document.body.appendChild(probe)
    const clipped = [...table.querySelectorAll<HTMLInputElement>('input:not([type=checkbox])')].some((input) => {
      const style = getComputedStyle(input)
      probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:${style.font};letter-spacing:${style.letterSpacing}`
      // A disabled empty field hides its placeholder below sm (see WorkScheduleEditor), so only real values are measured there.
      probe.textContent = input.value || (input.disabled && innerWidth < 640 ? '' : input.placeholder)
      const inner = input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      return input.scrollWidth > input.clientWidth || probe.getBoundingClientRect().width > inner
    })
    probe.remove()
    return {
      overflow: container.scrollWidth - container.clientWidth,
      cellCutOff: cell.getBoundingClientRect().right - container.getBoundingClientRect().right,
      inputClipped: clipped,
    }
  })
}

const modes = [
  { mode: 'detail', title: 'the schedule is opened', prefix: 'hr-work-schedule-columns-fit' },
  { mode: 'new-version', title: 'a new version is started', prefix: 'hr-work-schedule-new-version-fit' },
] as const

for (const width of [1440, 768, 390]) {
  for (const { mode, title, prefix } of modes) {
    test(`AUT-1414: WHEN ${title} at ${width}px THEN all five columns fit without horizontal scroll`, async ({ page }, testInfo) => {
      const problems = await openSchedule(page, standard, width)
      if (mode === 'new-version') await page.getByRole('button', { name: /Neue Version/i }).first().click()
      const editor = page.getByTestId('work-schedule-editor')
      await expect(editor.getByRole('columnheader', { name: /Pause/i }).first()).toBeVisible()
      const measured = await scheduleFit(page)
      expect(measured.overflow).toBeLessThanOrEqual(1)
      expect(measured.cellCutOff).toBeLessThanOrEqual(1)
      expect(measured.inputClipped).toBe(false)
      await editor.scrollIntoViewIfNeeded()
      await editor.getByRole('table').first().scrollIntoViewIfNeeded()
      await testInfo.attach(`${prefix}-de-${width}`, { body: await editor.getByRole('table').first().screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  }
}

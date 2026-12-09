import { test, expect } from '@playwright/test'
import { scanA11y } from './a11y-checkpoint.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { gotoWithReadySession, useApiBearerToken } from './harness.ts'
import { DE_FULLSTACK_STATUS, DE_FULLSTACK_WORKSHOP } from './de-copy.ts'
import { workshopOrderAssignAria } from '../e2e/helpers/de-workshop.ts'

test.describe('Full-stack workshop mechanic queue flow', () => {
  test('flow 4: assign on board → mechanic queue → start and complete task', async ({
    page,
  }) => {
    const fixture = loadE2eFullstackFixture()

    await gotoWithReadySession(page, '/workshop/board')
    await expect(page.getByTestId('board-column-unassigned')).toBeVisible()
    await expect(page.getByTestId('board-column-unassigned')).toContainText(
      fixture.workshopOrderNumber,
    )
    await scanA11y(page, 'workshop-board')

    const assignResponse = page.waitForResponse(
      (response) =>
        response.url().includes('/api/workshop/board/assign') &&
        response.request().method() === 'PATCH',
    )
    await page
      .getByRole('button', {
        name: workshopOrderAssignAria(fixture.workshopOrderNumber),
      })
      .click()
    await page.getByTestId(`assign-mechanic-${fixture.mechanicEmployeeId}`).click()
    const assignResult = await assignResponse
    expect(assignResult.ok()).toBeTruthy()

    await useApiBearerToken(page, fixture.mechanicAuthToken)

    await page.goto('/mechanic/queue')
    await expect(
      page.getByRole('heading', { name: DE_FULLSTACK_WORKSHOP.mechanicQueueTitle }),
    ).toBeVisible()
    await expect(page.getByText(fixture.workshopTaskTitle)).toBeVisible()
    await scanA11y(page, 'mechanic-queue')

    // AUT-2212: a mechanic session reaches the push settings (no 403) from the queue header.
    const preferencesResponse = page.waitForResponse(
      (response) =>
        response.url().includes('/api/v1/me/push/preferences') &&
        response.request().method() === 'GET',
    )
    await page.getByRole('button', { name: DE_FULLSTACK_WORKSHOP.mechanicNotificationsLink }).click()
    expect((await preferencesResponse).status()).toBe(200)
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')

    await page.getByRole('link', { name: fixture.workshopTaskTitle }).click()
    await expect(page).toHaveURL(`/mechanic/tasks/${fixture.workshopTaskId}`)

    const startButton = page.getByRole('button', {
      name: DE_FULLSTACK_WORKSHOP.mechanicTask.start,
      exact: true,
    })
    await expect(startButton).toBeVisible()
    await scanA11y(page, 'mechanic-task-detail')

    await startButton.click()
    // AUT-1492: the fixture mechanic is not clocked in, so the start offers "Kommen und starten".
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: DE_FULLSTACK_WORKSHOP.mechanicClockInStart.confirm })
      .click()
    await page
      .getByRole('button', { name: DE_FULLSTACK_WORKSHOP.mechanicTask.complete, exact: true })
      .click()

    await expect(page.getByText(DE_FULLSTACK_STATUS.DONE).first()).toBeVisible()
  })
})

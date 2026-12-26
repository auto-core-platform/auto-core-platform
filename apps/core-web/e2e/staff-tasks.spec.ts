import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { createMockCustomerDetailResponse } from './utils/mock-factories';
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake';
import { mockDetailPageSections } from './utils/detail-page-defaults';
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents';
import { mockVisualDashboard } from './helpers/visual-dashboard';
import { expectNoPageScroll } from './utils/phone-layout';
import { heightOf } from './utils/height-of';
import deTasks from '../../../locales/de/tasks.json' with { type: 'json' };

const CUSTOMER_ID = 'cust-task-001';

const todayInBrowser = (page: Page) =>
  page.evaluate(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  });

test.use({ viewport: { width: 375, height: 844 } });

test.beforeEach(async ({ page }) => {
  await mockDetailPageSections(page, `/customers/${CUSTOMER_ID}`);
  await ensureDefaultScopeContextHandshake(page);
  await mockNoLegacyDocuments(page);
});

test('WHEN reception taps Rückruf on a customer and saves THEN the callback is linked to that customer', async ({ page }, testInfo) => {
  const posts: unknown[] = [];
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
    route.fulfill({ json: createMockCustomerDetailResponse({ id: CUSTOMER_ID, phone: '+43 660 1234567' }) }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/tyre-sets/by-customer/${CUSTOMER_ID}`)), (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/tasks/assignees'), (route) =>
    route.fulfill({ json: { me: 'm-1', members: [{ id: 'm-2', name: 'Anna Berger' }], roles: ['ACCOUNTING'] } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/tasks'), (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { data: [] } });
    posts.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: {} });
  });
  await page.goto(`/customers/${CUSTOMER_ID}`);
  const today = await todayInBrowser(page);

  await page.getByRole('button', { name: deTasks.buttons.callback, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: deTasks.dialog.callback });
  const save = dialog.getByRole('button', { name: deTasks.buttons.save });
  await expect(save).toBeEnabled();
  await expect.poll(heightOf(save)).toBeGreaterThanOrEqual(44);
  await expectNoPageScroll(page);
  await testInfo.attach('tasks-callback-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' });

  await save.click();

  await expect(dialog).toBeHidden();
  await expect.poll(() => posts).toEqual([expect.objectContaining({ kind: 'CALLBACK', customer_id: CUSTOMER_ID, due_on: today })]);
});

test('WHEN a member opens the dashboard THEN their tasks show with phone number and one-tap results', async ({ page }, testInfo) => {
  const task = {
    id: 'task-1',
    kind: 'CALLBACK',
    priority: 'URGENT',
    status: 'OPEN',
    text: 'Kunde wegen der Rechnung vor 15 Uhr zurückrufen',
    due_time: '15:00',
    bucket: 'TODAY',
    assignee_member_id: 'm-1',
    assignee_name: 'Eva Empfang',
    assignee_role: null,
    away_reason: null,
    can_take: false,
    can_work: true,
    can_reassign: true,
    other_site_name: null,
    is_new: false,
    call_attempts: 1,
    phone: '+43 660 1234567',
    links: [{ type: 'customer', id: CUSTOMER_ID, label: 'Autohaus Muster Gesellschaft mbH' }],
    hidden_links: 0,
  };
  // Tall enough that the bottom bar does not cover the card in the screenshot.
  await page.setViewportSize({ width: 375, height: 1400 });
  await mockVisualDashboard(page);
  const today = await todayInBrowser(page);
  await page.route(AutoCorePage.apiRouteMatcher('/api/tasks/mine'), (route) =>
    route.fulfill({ json: { tasks: [{ ...task, due_on: today }], follow_ups: [], for_reassignment: [] } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tasks\/assignees/), (route) =>
    route.fulfill({ json: { me: 'm-1', members: [{ id: 'm-2', name: 'Anna Berger' }], roles: ['ACCOUNTING'] } }),
  );
  await page.goto('/dashboard');

  const card = page.getByTestId('my-tasks-card');
  await expect(card.getByRole('link', { name: task.phone })).toBeVisible();
  const reached = card.getByRole('button', { name: deTasks.buttons.reached, exact: true });
  await expect.poll(heightOf(reached)).toBeGreaterThanOrEqual(44);
  await expectNoPageScroll(page);
  await testInfo.attach('tasks-my-tasks-de-375', { body: await card.screenshot(), contentType: 'image/png' });

  await card.getByRole('button', { name: deTasks.buttons.notReached, exact: true }).click();
  const notReached = page.getByRole('dialog', { name: deTasks.dialog.notReached });
  await expect(notReached.getByRole('button', { name: deTasks.buttons.move })).toBeEnabled();
  await testInfo.attach('tasks-not-reached-dialog-de-375', { body: await notReached.screenshot(), contentType: 'image/png' });
  await page.keyboard.press('Escape');
  await expect(notReached).toBeHidden();

  await card.getByRole('button', { name: deTasks.buttons.reassign, exact: true }).click();
  const reassign = page.getByRole('dialog', { name: deTasks.dialog.reassign });
  await expect(reassign.getByText(deTasks.reasons.assigneeRequired)).toBeVisible();
  await testInfo.attach('tasks-reassign-dialog-de-375', { body: await reassign.screenshot(), contentType: 'image/png' });
});

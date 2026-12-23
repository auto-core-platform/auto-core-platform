import { test, expect } from './fixtures/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { WorkshopPOM } from './pom/WorkshopPOM';
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' };

const ORDER_ID = 'WS-AUT-2269';
const vehicle = { make: 'Skoda', model: 'Octavia' };
const labor = {
  id: 'li-labor',
  type: 'LABOR',
  itemNo: 'LAB-01',
  description: 'Labor line',
  qty: 1.5,
  unitPrice: 100,
  laborOperationId: '550e8400-e29b-41d4-a716-446655440000',
  standardAw: 1.5,
  actualHours: null,
  internalCostRate: 55,
};

test.describe('Enter on single-field workshop entries (AUT-2269)', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test('WHEN Enter is pressed in the quick-add and actual-hours fields at 1280px THEN the task is added and the hours persist', async ({ page }, testInfo) => {
    const workshop = new WorkshopPOM(page);
    const extraTasks: Array<{ id: string; title: string }> = [];
    let lineItems: unknown[] = [labor];
    const payload = () => {
      const base = workshop.orderPayload(ORDER_ID, vehicle, lineItems);
      return {
        ...base,
        tasks: [
          ...base.tasks,
          ...extraTasks.map((t) => ({ ...t, status: 'NOT_STARTED', done: false, lineItems: [], mechanicNotes: '' })),
        ],
      };
    };
    const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
      route.fulfill(json({ mechanics: [], bays: [] })),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
      route.fulfill(json(payload())),
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/tasks`), async (route) => {
      const { title } = route.request().postDataJSON() as { title: string };
      const task = { id: `TASK-NEW-${extraTasks.length}`, title };
      extraTasks.push(task);
      await route.fulfill(json(task));
    });
    await page.route(
      AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/tasks/TASK-1/line-items`),
      async (route) => {
        const body = route.request().postDataJSON() as { items: Array<Record<string, unknown>> };
        lineItems = body.items.map((item, index) => ({ ...item, id: `li-${index}` }));
        await route.fulfill(json(payload()));
      },
    );

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/VEH-1'), (route) => route.fulfill({ json: payload().vehicle }));
    await workshop.gotoOrder(ORDER_ID);

    const quickAdd = page.getByPlaceholder(deWorkshop.taskList.newTaskPlaceholder);
    await expect(quickAdd).toHaveAttribute('enterkeyhint', 'send');
    await quickAdd.fill('Bremsen prüfen');
    await quickAdd.press('Enter');
    await expect(page.locator('[data-workshop-task-row="true"]').filter({ hasText: 'Bremsen prüfen' })).toBeVisible();
    await testInfo.attach('aut-2269-quick-add-enter-de-1280', { body: await page.screenshot(), contentType: 'image/png' });

    await workshop.openTask('General Inspection');
    const hours = page.getByLabel(deWorkshop.taskLineEditor.actualHoursAria);
    await expect(hours).toHaveAttribute('enterkeyhint', 'done');
    await hours.fill('1.75');
    await hours.press('Enter');
    await expect(hours).toHaveValue('1,75');
    await expect.poll(() => lineItems).toEqual([expect.objectContaining({ id: 'li-0', actualHours: 1.75 })]);
    // The save replaces the field; the focus must not come back to the new one.
    await expect(hours).not.toBeFocused();
    await testInfo.attach('aut-2269-actual-hours-enter-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
  });
});

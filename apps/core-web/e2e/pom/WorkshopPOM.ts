import { Page, expect } from '@playwright/test';
import { AutoCorePage } from './AutoCorePage';
import { DE_WORKSHOP } from '../helpers/de-workshop';

/**
 * WorkshopPOM extends AutoCorePage with Workshop-domain interactions.
 *
 * Covers:
 * - Navigating to a specific workshop order detail page.
 * - Opening a task row (uses `data-workshop-task-row="true"` attribute).
 * - Searching the parts / labor catalog within an expanded task.
 * - Mocking a workshop order with an OpenAPI-aligned payload.
 */
export class WorkshopPOM extends AutoCorePage {
  constructor(page: Page) {
    super(page, 'Order');
  }

  async gotoOrder(id: string) {
    // The protocol card of the order page reads the check-in (AUT-3907). A context route: a spec's own mock still wins.
    await this.page.context().route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${id}/check-in`), (route) =>
      route.request().method() === 'GET' ? route.fulfill({ contentType: 'application/json', body: 'null' }) : route.fallback(),
    );
    await this.navigate(`/workshop/orders/${id}`);
  }

  async openTask(title: string) {
    const taskRow = this.page
      .locator('[data-workshop-task-row="true"]')
      .filter({ hasText: title })
      .first();
    await expect(taskRow).toBeVisible();
    // The task table row toggles through its title button (aria-expanded).
    await taskRow.locator('button[aria-expanded]').first().click();

    await expect(
      this.page.getByRole('combobox', { name: DE_WORKSHOP.taskLineEditor.searchPlaceholder }),
    ).toBeVisible();
  }

  async searchCatalog(query: string) {
    const searchInput = this.page.getByRole('combobox', { name: DE_WORKSHOP.taskLineEditor.searchPlaceholder });
    const catalogSearchResponse = this.page.waitForResponse(
      (response) =>
        response.url().includes('/api/catalog/search') && response.request().method() === 'GET',
    );
    await searchInput.fill(query);
    await catalogSearchResponse;

    // cmdk exposes the suggestions panel as a listbox (accessible name is not localized)
    await expect(this.page.getByRole('listbox').first()).toBeVisible();
  }

  /**
   * Mocks the workshop order detail endpoint with a minimal OpenAPI-aligned payload.
   * Must be called BEFORE navigating so the interceptor is registered first.
   */
  async mockOrderDetails(
    id: string,
    vehicle: { make: string; model: string },
    lineItems: unknown[] = [],
    scheduledStartAt?: string,
  ) {
    // A line search without a part asks for similar ones ("Meinten Sie").
    await this.page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }),
    );
    await this.page.route(
      AutoCorePage.apiRouteMatcher('/api/workshop/resources'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ mechanics: [], bays: [] }),
        });
      },
    );

    // The vehicle card loads the vehicle itself. A context route: a spec's own vehicle mock still wins.
    await this.page.context().route(AutoCorePage.apiRouteMatcher('/api/vehicles/VEH-1'), (route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: this.orderPayload(id, vehicle).vehicle }) : route.fallback(),
    );

    await this.page.route(
      AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${id}`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(this.orderPayload(id, vehicle, lineItems, scheduledStartAt)),
        });
      },
    );
  }

  /** Order detail payload shared by the GET mock and mutation responses. */
  orderPayload(id: string, vehicle: { make: string; model: string }, lineItems: unknown[] = [], scheduledStartAt?: string) {
    return {
      ...(scheduledStartAt ? { scheduled_start_at: scheduledStartAt } : {}),
      id,
      order_number: `WS-TEST-${id}`,
      status: 'OPEN',
      vehicle_id: 'VEH-1',
      customer_id: 'CUST-1',
      reported_issue: 'Test maintenance',
      customer: {
        id: 'CUST-1',
        type: 'PRIVATE',
        first_name: 'Test',
        last_name: 'User',
        company_name: null,
      },
      vehicle: { id: 'VEH-1', ...vehicle, year: 2020, plate: 'TEST-1' },
      tasks: [
        {
          id: 'TASK-1',
          title: 'General Inspection',
          status: 'NOT_STARTED',
          done: false,
          lineItems,
          mechanicNotes: '',
        },
      ],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }
}

import { test, expect, type Page, type Route } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { DE_VEHICLE_STOCK } from './helpers/de-vehicle-stock';
import { expectNoPageScroll, PHONE_WIDTHS } from './utils/phone-layout';
import { trackErrors } from './utils/track-errors';
import deCommon from '../../../locales/de/common.json' with { type: 'json' };
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' };
import deErrors from '../../../locales/de/errors.json' with { type: 'json' };
import { mockNoEmployees } from './utils/mock-employees';

const SALE_ID = 'sale-1';
const VEHICLE_ID = 'vehicle-1';
const SHORTENING_MESSAGE = 'Für die Verkürzung ist das Datum der Erstzulassung erforderlich.';
const SHORTENING_CHECKBOX = DE_VEHICLE_STOCK.sale.warranty.shorteningNegotiated;

function createSale(overrides: Record<string, unknown> = {}) {
  return {
    id: SALE_ID,
    sale_number: 'VS-2026-0001',
    status: 'DRAFT',
    vehicle_id: VEHICLE_ID,
    customer_id: 'buyer-1',
    sale_price: 12000,
    contract_concluded_at: '2026-10-01T00:00:00.000Z',
    handed_over_at: '2026-10-08T00:00:00.000Z',
    buyer_is_consumer: true,
    gewaehrleistung_shortened_negotiated: false,
    gewaehrleistung_note: null,
    garantie_months: null,
    garantie_terms: null,
    trade_in_purchase: null,
    customer: { id: 'buyer-1', type: 'PRIVATE', first_name: 'Test', last_name: 'Customer', email: null },
    ...overrides,
  };
}

const stockVehicle = {
  id: VEHICLE_ID,
  year: 2020,
  make: 'Volkswagen',
  model: 'Golf',
  vin: null,
  plate: null,
  color: null,
  stock_status: 'IN_STOCK',
  inventory_role: 'DEALER',
  mileage: null,
  cost_basis: 10000,
  first_registration_date: '2020-01-02',
  reserved_for_customer_id: null,
  location_id: null,
  key_number: null,
  registration_certificate_no: null,
  ledger_entries: [],
  purchases: [],
  sales: [],
  workshop_orders: [],
};

async function fulfillJson(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

async function mockSalePage(
  page: Page,
  sale: ReturnType<typeof createSale>,
  onPatch: (route: Route) => Promise<void>,
  vehicle: Record<string, unknown> = stockVehicle,
) {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) =>
    fulfillJson(route, vehicle),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}/listing`), (route) => fulfillJson(route, {}));
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/notices`), (route) =>
    fulfillJson(route, { data: [], open_count: 0 }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/parties`), (route) => fulfillJson(route, { data: [], suggested_bill_to: null }));
  // The trade-in section reads the buyer's vehicles from the customer detail.
  await page.route(/\/api\/customers\/[^/?]+(\?.*)?$/, (route) =>
    fulfillJson(route, { id: 'buyer-1', type: 'PRIVATE', first_name: 'Test', last_name: 'Customer', email: null, vehicles: [], workshop_orders: [] }),
  );
  // The trade-in section looks up the buyer's vehicles (VIN search).
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) =>
    fulfillJson(route, { data: [], meta: { total: 0, page: 1, pageSize: 50, pageCount: 1 } }),
  );
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}`), async (route) => {
    if (route.request().method() === 'PATCH') return onPatch(route);
    return fulfillJson(route, sale);
  });
}

test.describe('Vehicle sale Gewährleistung save feedback', () => {
  test('shows a refused shortening inline on the Verkürzung checkbox', async ({ page }) => {
    const corePage = new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle);
    await mockSalePage(page, createSale({ handed_over_at: null, contract_concluded_at: null }), (route) =>
      fulfillJson(route, { statusCode: 422, message: SHORTENING_MESSAGE, error: 'Unprocessable Entity', code: 'GEWAEHRLEISTUNG_FIRST_REGISTRATION_REQUIRED' }, 422),
    );

    await corePage.navigate(`/vehicle-stock/sales/${SALE_ID}`);

    const patchRequest = page.waitForRequest((req) => req.method() === 'PATCH' && req.url().includes(`/api/vehicle-sales/${SALE_ID}`));
    await page.getByRole('checkbox', { name: SHORTENING_CHECKBOX }).click();
    await patchRequest;

    const checkbox = page.getByRole('checkbox', { name: SHORTENING_CHECKBOX });
    await expect(page.getByRole('alert')).toHaveText(SHORTENING_MESSAGE);
    await expect(checkbox).toHaveAttribute('aria-invalid', 'true');
    await expect(checkbox).toHaveAccessibleDescription(SHORTENING_MESSAGE);
    await expect(page.getByText(DE_VEHICLE_STOCK.sale.saveStatus.error)).toBeVisible();
    await expect(page.getByText(DE_VEHICLE_STOCK.sale.saveStatus.saving)).toHaveCount(0);
  });

  test('reopening an unchanged sale does not send a save', async ({ page }) => {
    const corePage = new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle);
    let patchCount = 0;
    await mockSalePage(page, createSale(), async (route) => {
      patchCount += 1;
      await fulfillJson(route, createSale());
    });

    await corePage.navigate(`/vehicle-stock/sales/${SALE_ID}`);
    await expect(page.getByRole('heading', { name: DE_VEHICLE_STOCK.sale.gewaehrleistung })).toBeVisible();
    await page.waitForTimeout(1500);

    expect(patchCount).toBe(0);
    await expect(page.getByText(DE_VEHICLE_STOCK.sale.saveStatus.saving)).toHaveCount(0);
  });
});

test.describe('Vehicle sale missing first registration (AUT-1707)', () => {
  for (const width of [1280, 375]) {
    test(`${width}px: no help line until the shortening is checked, then the inline registration field`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const errors = trackErrors(page);
      await mockNoEmployees(page);
      for (const path of ['/api/me/sites', '/api/saved-views']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) => fulfillJson(route, []));
      }
      await mockSalePage(page, createSale({ handed_over_at: null }), (route) => fulfillJson(route, createSale()), {
        ...stockVehicle,
        first_registration_date: null,
      });
      await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/sales/${SALE_ID}`);

      const checkbox = page.getByRole('checkbox', { name: SHORTENING_CHECKBOX });
      await expect(checkbox).toBeVisible();
      await expect(page.getByText(SHORTENING_MESSAGE)).toHaveCount(0);
      await expect(page.getByRole('textbox', { name: deVehicleStock.sale.warranty.firstRegistrationLabel })).toHaveCount(0);
      await checkbox.scrollIntoViewIfNeeded();
      await testInfo.attach(`sale-shortening-unchecked-no-help-line-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });

      await checkbox.click();
      await expect(page.getByText(SHORTENING_MESSAGE).first()).toHaveClass(/text-destructive/);
      const field = page.getByRole('textbox', { name: deVehicleStock.sale.warranty.firstRegistrationLabel });
      await expect(field).toBeVisible();
      await field.scrollIntoViewIfNeeded();
      await testInfo.attach(`sale-shortening-checked-registration-field-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' });
      expect(errors).toEqual([]);
    });
  }
});

test.describe('Vehicle sale shortening with handover date and missing first registration (AUT-1707)', () => {
  test('saves the shortening once the first registration is entered', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockNoEmployees(page);
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => fulfillJson(route, []));
    }
    const salePatches: Array<Record<string, unknown>> = [];
    await mockSalePage(
      page,
      createSale(),
      async (route) => {
        salePatches.push(route.request().postDataJSON());
        if (salePatches.length === 1) {
          return fulfillJson(route, { statusCode: 422, message: SHORTENING_MESSAGE, error: 'Unprocessable Entity', code: 'GEWAEHRLEISTUNG_FIRST_REGISTRATION_REQUIRED' }, 422);
        }
        return fulfillJson(route, createSale({ gewaehrleistung_shortened_negotiated: true }));
      },
      { ...stockVehicle, first_registration_date: null },
    );
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) =>
      route.request().method() === 'PATCH'
        ? fulfillJson(route, { ...stockVehicle, first_registration_date: '2020-01-02' })
        : fulfillJson(route, { ...stockVehicle, first_registration_date: null }),
    );
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/sales/${SALE_ID}`);

    await page.getByRole('checkbox', { name: SHORTENING_CHECKBOX }).click();
    await expect(page.getByText(DE_VEHICLE_STOCK.sale.saveStatus.error)).toBeVisible();
    await page.getByRole('textbox', { name: deVehicleStock.sale.warranty.firstRegistrationLabel }).fill('02.01.2020');

    await expect(page.getByText(deVehicleStock.sale.saveStatus.saved)).toBeVisible();
    expect(salePatches).toHaveLength(2);
    expect(salePatches[1]).toMatchObject({ gewaehrleistung_shortened_negotiated: true });
    await testInfo.attach('sale-shortening-saved-after-registration-de-1280', { body: await page.screenshot(), contentType: 'image/png' });
    // The 422 of the first save is the expected refusal; no other request may fail.
    expect(errors.filter((entry) => !entry.includes('422'))).toEqual([]);
  });
});

// AUT-883 validation: on a phone the header pushed "Rechnung ausstellen" to x=700, outside the screen and under the status badge.
test.describe('Vehicle sale header on a phone (AUT-883)', () => {
  for (const width of PHONE_WIDTHS) {
    test(`${width}px: no page scroll and every header action reachable with a 44px target`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await mockSalePage(page, createSale(), (route) => fulfillJson(route, createSale()));
      await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/sales/${SALE_ID}`);
      await expect(page.getByRole('button', { name: deVehicleStock.sale.finalizeInvoice })).toBeVisible();

      await expectNoPageScroll(page);
      for (const name of [deVehicleStock.sale.backToVehicleAria, deVehicleStock.sale.downloadKaufvertrag, deVehicleStock.sale.finalizeInvoice]) {
        const box = (await page.getByRole('button', { name }).boundingBox())!;
        expect(box.x, `${name} starts on screen`).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, `${name} ends on screen`).toBeLessThanOrEqual(width);
        expect(box.height, `${name} height`).toBeGreaterThanOrEqual(44);
        expect(box.width, `${name} width`).toBeGreaterThanOrEqual(44);
      }
    });
  }
});

const confirmText = deVehicleStock.sale.confirm;

for (const viewport of [{ name: 'desktop', width: 1280 }, { name: '375', width: 375 }]) {
  test.describe(`Vehicle sale invoice confirmation (${viewport.name})`, () => {
    test.use({ viewport: { width: viewport.width, height: 800 } });

    async function openSale(page: Page, finalizeRequests: string[]) {
      await mockNoEmployees(page);
      for (const path of ['/api/me/sites', '/api/saved-views']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) => fulfillJson(route, []));
      }
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/finalize`), (route) => {
        finalizeRequests.push(route.request().method());
        return fulfillJson(route, { ...createSale({ status: 'INVOICED' }), invoice: { id: 'invoice-1', invoice_number: 'RE-1' } });
      });
      await mockSalePage(
        page,
        createSale({ handed_over_at: null, customer: { id: 'buyer-1', type: 'PRIVATE', first_name: 'Susi', last_name: 'Sorglos', email: null } }),
        (route) => fulfillJson(route, createSale()),
        { ...stockVehicle, first_registration_date: null },
      );
      await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/sales/${SALE_ID}`);
      await page.getByRole('button', { name: deVehicleStock.sale.finalizeInvoice }).click();
    }

    test('shows the summary with warnings and sends no finalize request on cancel', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      const finalizeRequests: string[] = [];
      await openSale(page, finalizeRequests);

      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toContainText(confirmText.title);
      await expect(dialog).toContainText('Susi Sorglos');
      await expect(dialog).toContainText(confirmText.missingHandover);
      await expect(dialog).toContainText(confirmText.missingFirstRegistration);
      await expect(dialog).toContainText(confirmText.irreversible);
      await expectNoPageScroll(page);
      await testInfo.attach(`finalize-confirm-dialog-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });

      await dialog.getByRole('button', { name: 'Abbrechen' }).click();
      await expect(dialog).toBeHidden();
      expect(finalizeRequests).toEqual([]);
      await testInfo.attach(`finalize-confirm-cancelled-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' });
      expect(errors).toEqual([]);
    });

    test('AUT-3468: a taken invoice number is named with a way to the number series', async ({ page }, testInfo) => {
      await openSale(page, []);
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/finalize`), (route) =>
        fulfillJson(route, {
          statusCode: 409,
          code: 'INVOICE_NUMBER_ALREADY_USED',
          message: 'Invoice number RE-2026-0001 is already used. Free from 79.',
          takenNumber: 'RE-2026-0001',
          nextFreeNumber: '79',
          legalEntityId: 'le-1',
        }, 409),
      );
      await page.getByRole('alertdialog').getByRole('button', { name: confirmText.confirmLabel }).click();

      await expect(page.getByText('RE-2026-0001 ist schon vergeben. Frei ab 79.')).toBeVisible();
      const action = page.getByRole('button', { name: deCommon.invoiceNumber.openSettings });
      await expect(action).toBeVisible();
      await testInfo.attach(`vehicle-sale-number-taken-de-${viewport.name}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
      await action.click();
      await expect(page).toHaveURL(/\/settings\/finance\?legalEntityId=le-1$/);
    });

    test('calls finalize only after confirming', { tag: ['@golden-vehicle'] }, async ({ page }) => {
      const errors = trackErrors(page);
      const finalizeRequests: string[] = [];
      await openSale(page, finalizeRequests);

      expect(finalizeRequests).toEqual([]);
      const request = page.waitForRequest((req) => req.url().includes(`/api/vehicle-sales/${SALE_ID}/finalize`));
      await page.getByRole('alertdialog').getByRole('button', { name: confirmText.confirmLabel }).click();
      await request;
      expect(finalizeRequests).toEqual(['POST']);
      expect(errors).toEqual([]);
    });
  });
}

// AUT-2265: the sale page carries no explanatory paragraphs (Kompakte Texte).
for (const viewport of [{ name: 'desktop', width: 1280 }, { name: '375', width: 375 }]) {
  test.describe(`Vehicle sale compact texts (${viewport.name})`, () => {
    test.use({ viewport: { width: viewport.width, height: 900 } });

    test('WHEN the vehicle sale page is opened THEN Inzahlungnahme and Gewährleistung show no explanatory paragraphs', async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      await mockNoEmployees(page);
      for (const path of ['/api/me/sites', '/api/saved-views']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) => fulfillJson(route, []));
      }
      await mockSalePage(page, createSale(), (route) => fulfillJson(route, createSale()));
      await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/sales/${SALE_ID}`);

      const tradeIn = page.getByRole('region', { name: deVehicleStock.sale.tradeIn.title });
      const warranty = page.getByRole('region', { name: deVehicleStock.sale.gewaehrleistung });
      await expect(tradeIn).toBeVisible();
      await expect(warranty).toBeVisible();
      await expect(tradeIn.locator('p').filter({ hasText: /angerechnet|Speichern Sie den Verkauf/ })).toHaveCount(0);
      await expect(warranty.getByText(/Ohne Dauer erscheint im Kaufvertrag/)).toHaveCount(0);
      await expect(warranty.getByText(/zusätzlich zur gesetzlichen Gewährleistung/)).toHaveCount(0);
      if (viewport.width === 375) await expectNoPageScroll(page);
      await testInfo.attach(`sale-no-explanations-de-${viewport.width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
      expect(errors).toEqual([]);
    });
  });
}

test.describe('Vehicle sale handover after the invoice (AUT-3582)', () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test('WHEN an invoiced sale without a handover date gets one THEN the periods appear', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    await mockNoEmployees(page);
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => fulfillJson(route, []));
    }
    let sale = createSale({ status: 'INVOICED', handed_over_at: null });
    const corrections: Array<Record<string, unknown>> = [];
    await mockSalePage(page, sale, (route) => fulfillJson(route, sale));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/trade-in-value`), (route) =>
      fulfillJson(route, { sale_status: 'INVOICED', blocked_code: null, invoice_number: null, open_amount: null, trade_in: null, revaluations: [] }),
    );
    // Registered after mockSalePage, so these answer first and the page reads the sale as it is after the correction.
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}`), (route) => fulfillJson(route, sale));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/gewaehrleistung-correction`), (route) => {
      corrections.push(route.request().postDataJSON());
      sale = createSale({
        status: 'INVOICED',
        handed_over_at: corrections[0].handed_over_at,
        gewaehrleistung_ends_on: '2028-10-08T00:00:00.000Z',
        presumption_ends_on: '2027-10-08T00:00:00.000Z',
        gewaehrleistung_status: 'ACTIVE',
      });
      return fulfillJson(route, sale, 201);
    });
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/sales/${SALE_ID}`);

    const texts = deVehicleStock.sale.correction;
    const record = page.getByRole('button', { name: texts.recordHandover });
    await expect.poll(async () => Math.round((await record.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44);

    await page.getByRole('button', { name: texts.correct }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('textbox', { name: texts.reason })).toBeVisible();
    await expectNoPageScroll(page);
    await testInfo.attach('sale-warranty-correction-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    await dialog.getByRole('button', { name: texts.cancel }).click();

    await record.click();
    await expect(dialog.getByRole('textbox', { name: deVehicleStock.sale.handoverDate })).not.toHaveValue('');
    await testInfo.attach('sale-record-handover-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    await dialog.getByRole('button', { name: texts.save }).click();

    const fristen = page.getByText('Basisfrist bis 08.10.2028');
    await expect(fristen).toBeVisible();
    await expect(record).toHaveCount(0);
    expect(corrections).toHaveLength(1);
    expect(corrections[0]).toMatchObject({ reason: texts.handoverReason, buyer_is_consumer: true });
    await fristen.scrollIntoViewIfNeeded();
    // The confirmation toast slides in from the right; measure the page once it has gone.
    await expect(page.getByText(texts.saved)).toHaveCount(0, { timeout: 10_000 });
    await expectNoPageScroll(page);
    await testInfo.attach('sale-handover-recorded-periods-de-375', { body: await page.screenshot(), contentType: 'image/png' });
    expect(errors).toEqual([]);
  });
});

test.describe('Vehicle sale errors name the field (AUT-3585)', () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test('WHEN the trade-in is incomplete or the contract date is missing THEN the field and the fix are named', async ({ page }, testInfo) => {
    await mockNoEmployees(page);
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => fulfillJson(route, []));
    }
    await mockSalePage(page, createSale(), (route) => fulfillJson(route, createSale()));
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-sales/${SALE_ID}/kaufvertrag/pdf`), (route) =>
      fulfillJson(route, { statusCode: 422, code: 'KAUFVERTRAG_CONTRACT_DATE_REQUIRED' }, 422),
    );
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/sales/${SALE_ID}`);

    const tradeIn = page.getByRole('region', { name: deVehicleStock.sale.tradeIn.title });
    await tradeIn.getByRole('textbox', { name: deVehicleStock.sale.tradeIn.allowanceLabel }).fill('5000');
    await tradeIn.getByRole('textbox', { name: deVehicleStock.sale.tradeIn.vin }).fill('TRDNB0000000000O1');
    const issue = page.getByRole('button', { name: deVehicleStock.sale.finalizeInvoice });
    await expect(issue).toBeDisabled();
    await expect(issue).toHaveAccessibleDescription(deVehicleStock.sale.tradeIn.finalizeBlocked);
    const vin = tradeIn.getByRole('textbox', { name: deVehicleStock.sale.tradeIn.vin });
    await expect(vin).toHaveAttribute('aria-invalid', 'true');
    await expect(vin).toHaveAccessibleDescription(deVehicleStock.sale.tradeIn.validation.vinInvalid);
    await vin.scrollIntoViewIfNeeded();
    await testInfo.attach('sale-trade-in-incomplete-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });

    await page.getByRole('button', { name: deVehicleStock.sale.downloadKaufvertrag }).click();
    await expect(page.getByText(deErrors.codes.KAUFVERTRAG_CONTRACT_DATE_REQUIRED)).toBeVisible();
    await testInfo.attach('sale-kaufvertrag-contract-date-missing-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' });
  });
});

import { test, expect, type Locator, type Page, type Route, type TestInfo } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { mockVehicleNovaStatus } from './helpers/vehicle-nova-status-mock';
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants';
import { createMockListResponse, createMockCustomer } from './utils/mock-factories';
import { mockNoEmployees } from './utils/mock-employees';
import { expectNoPageScroll } from './utils/phone-layout';
import { trackErrors } from './utils/track-errors';
import { draftPurchase, mockPurchaseBase, pickPurchaseVendor } from './utils/vehicle-purchase-mocks';
import { deVehicleStock } from '../src/test/de-vehicleStock';
import enVehicleStock from '../../../locales/en/vehicleStock.json' with { type: 'json' };

/** AUT-3570: typed German numbers are stored as typed, unclear ones are not saved, wheel and arrows do nothing. */
const p = deVehicleStock.purchase;
const sale = deVehicleStock.sale;
const tradeInCopy = deVehicleStock.sale.tradeIn;
const reservation = deVehicleStock.reservation;
const unclear = deVehicleStock.numberField;

test.use({ viewport: { width: 375, height: 812 } });

const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

async function shot(page: Page, testInfo: TestInfo, name: string, target?: Locator) {
  // Centred, so the fixed bars do not cover the field or its message.
  await target?.evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

/** Replaces the field's content key by key and leaves the field. */
async function type(field: Locator, text: string) {
  await field.clear();
  await field.pressSequentially(text);
  await field.blur();
}

async function expectWheelAndArrowsIgnored(page: Page, field: Locator, shown: string) {
  await field.click();
  await field.hover();
  await page.mouse.wheel(0, 120);
  await page.mouse.wheel(0, -120);
  await field.press('ArrowUp');
  await field.press('ArrowDown');
  await field.press('ArrowDown');
  await expect(field).toHaveValue(shown);
}

/** Purchase draft `p-1` with a stored price of 8.000; returns the PATCH bodies and the receive calls. */
async function mockStoredPurchase(page: Page) {
  const patches: Array<Record<string, unknown>> = [];
  const received: string[] = [];
  let stored = draftPurchase('p-1', { vin: 'WVWZZZ1JZXW000001', year: 2019 });
  await mockPurchaseBase(page);
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/p-1'), (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      patches.push(body);
      stored = { ...stored, ...body };
    }
    return json(route, stored);
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/p-1/receive'), (route) => {
    received.push(route.request().url());
    return json(route, stored);
  });
  return { patches, received };
}

async function openStoredPurchase(page: Page) {
  await new AutoCorePage(page, p.title).navigate('/vehicle-stock/purchases/p-1');
  await expect(page.getByLabel(p.purchasePrice)).toHaveValue('8.000,00');
}

test.describe('Vehicle purchase numbers (AUT-3570)', () => {
  for (const typed of ['12500', '12.500', '12.500,00']) {
    test(`WHEN the purchase price ${typed} and 125.000 km are typed THEN 12500 and 125000 are saved`, async ({ page }, testInfo) => {
      const errors = trackErrors(page);
      let created: Record<string, unknown> | null = null;
      await mockPurchaseBase(page);
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases'), (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        created = route.request().postDataJSON() as Record<string, unknown>;
        return json(route, draftPurchase('p-1', { ...created, vin: 'WVWZZZ1JZXW000001' }));
      });
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-purchases/p-1'), (route) =>
        json(route, draftPurchase('p-1', { ...created, vin: 'WVWZZZ1JZXW000001' })),
      );
      await new AutoCorePage(page, p.title).navigate('/vehicle-stock/purchases/new');
      await pickPurchaseVendor(page, 'Synthetic Vendor');
      await page.getByLabel(p.vin).fill('WVWZZZ1JZXW000001');
      await page.getByLabel(p.make).fill('Volkswagen');
      await page.getByLabel(p.model).fill('Golf VII');
      await type(page.getByLabel(p.mileage), '125.000');
      await type(page.getByLabel(p.purchasePrice), typed);
      await page.getByLabel(new RegExp(`^${p.year}`)).fill('2019');

      await expect.poll(() => created).toMatchObject({ purchase_price: 12500, mileage: 125000 });
      await expect(page.getByLabel(p.purchasePrice)).toHaveValue('12.500,00');
      await expect(page.getByLabel(p.mileage)).toHaveValue('125.000');
      if (typed === '12.500') await shot(page, testInfo, 'aut3570-purchase-formatted-de-375', page.getByLabel(p.purchasePrice));
      expect(errors).toEqual([]);
    });
  }

  test('WHEN price or mileage is unclear THEN the field says so, nothing is saved and receiving is blocked', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const { patches, received } = await mockStoredPurchase(page);
    await openStoredPurchase(page);
    const receive = page.getByRole('button', { name: p.receive });
    await expect(receive).toBeEnabled();

    await type(page.getByLabel(p.purchasePrice), '12.500.00');
    await expect(page.getByRole('alert').filter({ hasText: unclear.amount })).toBeVisible();
    await expect(page.getByLabel(p.purchasePrice)).toHaveAttribute('aria-invalid', 'true');
    await expect(receive).toBeDisabled();
    await expect(receive).toHaveAccessibleDescription(p.checkHint.replace('{{fields}}', p.purchasePrice));
    await expectNoPageScroll(page);
    await shot(page, testInfo, 'aut3570-purchase-unclear-price-de-375', page.getByLabel(p.purchasePrice));
    await shot(page, testInfo, 'aut3570-purchase-receive-blocked-de-375', receive);

    await type(page.getByLabel(p.purchasePrice), '8.000');
    await type(page.getByLabel(p.mileage), '125,5');
    await expect(page.getByRole('alert').filter({ hasText: unclear.integer })).toBeVisible();
    await expect(receive).toBeDisabled();
    await shot(page, testInfo, 'aut3570-purchase-unclear-mileage-de-375', page.getByLabel(p.mileage));
    // Past the autosave window.
    await page.waitForTimeout(1500);
    expect(patches).toEqual([]);
    expect(received).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('WHEN the wheel or arrow keys are used on price and mileage THEN the values stay', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const { patches } = await mockStoredPurchase(page);
    await openStoredPurchase(page);
    await expectWheelAndArrowsIgnored(page, page.getByLabel(p.purchasePrice), '8.000,00');
    await type(page.getByLabel(p.mileage), '125000');
    await expectWheelAndArrowsIgnored(page, page.getByLabel(p.mileage), '125.000');
    await expect.poll(() => patches.at(-1)).toMatchObject({ purchase_price: 8000, mileage: 125000 });
    await shot(page, testInfo, 'aut3570-purchase-wheel-ignored-de-375', page.getByLabel(p.purchasePrice));
    expect(errors).toEqual([]);
  });

  test('WHEN the UI is English THEN an unclear amount is reported in English', async ({ page }, testInfo) => {
    await page.addInitScript(([k, v]) => window.localStorage.setItem(k, v), [UI_LANGUAGE_STORAGE_KEY, 'en'] as const);
    const errors = trackErrors(page);
    const { patches } = await mockStoredPurchase(page);
    await new AutoCorePage(page, enVehicleStock.purchase.title).navigate('/vehicle-stock/purchases/p-1');
    const price = page.getByLabel(enVehicleStock.purchase.purchasePrice);
    await expect(price).toHaveValue('8,000.00');
    await type(price, '12.500,00');
    await expect(page.getByRole('alert').filter({ hasText: enVehicleStock.numberField.amount })).toBeVisible();
    await shot(page, testInfo, 'aut3570-purchase-unclear-price-en-375', price);
    expect(patches).toEqual([]);
    expect(errors).toEqual([]);
  });
});

const CUSTOMER = createMockCustomer({ id: 'cust-1', first_name: 'Susi', last_name: 'Sorglos' });
const VEHICLE = {
  id: 'vehicle-1', year: 2020, make: 'Volvo', model: 'V60', vin: null, plate: null, color: null,
  stock_status: 'IN_STOCK', inventory_role: 'DEALER', mileage: null, cost_basis: 10000,
  first_registration_date: '2020-01-02', reserved_for_customer_id: null, reserved_for_customer: null,
  reserved_until: null, reservation_note: null, reservation_deposit: null, reserved_by: null, reservation_history: [],
  location_id: null, key_number: null, registration_certificate_no: null,
  ledger_entries: [], purchases: [], sales: [], workshop_orders: [],
};

async function mockVehicle(page: Page) {
  await mockNoEmployees(page);
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => json(route, []));
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/vehicle-1/parties'), (route) => route.fulfill({ json: { data: [], suggested_bill_to: null } }));
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/vehicle-1/notices'), (route) =>
    json(route, { data: [], open_count: 0 }),
  );
  await mockVehicleNovaStatus(page, 'vehicle-1');
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/vehicle-1/listing'), (route) => json(route, {}));
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) => json(route, createMockListResponse([])));
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
    json(route, createMockListResponse([CUSTOMER])),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-1'), (route) =>
    json(route, { ...CUSTOMER, vehicles: [], workshop_orders: [] }),
  );
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => json(route, createMockListResponse([])));
}

/** Draft sale `sale-1` at 12.000; returns the price and trade-in writes and the finalize calls. */
async function mockStoredSale(page: Page) {
  const writes = { sale: [] as Array<Record<string, unknown>>, tradeIn: [] as Array<Record<string, unknown>>, finalized: 0 };
  let stored: Record<string, unknown> = {
    id: 'sale-1', sale_number: 'VS-1', status: 'DRAFT', vehicle_id: 'vehicle-1', customer_id: 'cust-1',
    sale_price: 12000, contract_concluded_at: '2026-10-01T00:00:00.000Z', buyer_is_consumer: true, trade_in_purchase: null, customer: CUSTOMER,
  };
  await mockVehicle(page);
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/vehicle-1'), (route) => json(route, VEHICLE));
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-sales/sale-1'), (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      writes.sale.push(body);
      stored = { ...stored, sale_price: body.sale_price };
    }
    return json(route, stored);
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-sales/sale-1/trade-in'), (route) => {
    writes.tradeIn.push(route.request().postDataJSON() as Record<string, unknown>);
    return json(route, stored);
  });
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-sales/sale-1/finalize'), (route) => {
    writes.finalized += 1;
    return json(route, stored);
  });
  return writes;
}

async function openStoredSale(page: Page) {
  await new AutoCorePage(page, sale.title).navigate('/vehicle-stock/sales/sale-1');
  await expect(page.getByLabel(sale.salePriceGross)).toHaveValue('12.000,00');
}

test.describe('Vehicle sale and trade-in numbers (AUT-3570)', () => {
  test('WHEN the sale price 14.990 is typed THEN 14990 is saved and wheel and arrows change nothing', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const writes = await mockStoredSale(page);
    await openStoredSale(page);
    const price = page.getByLabel(sale.salePriceGross);
    await type(price, '14.990');
    await expectWheelAndArrowsIgnored(page, price, '14.990,00');
    await expect.poll(() => writes.sale.at(-1)).toMatchObject({ sale_price: 14990 });
    await shot(page, testInfo, 'aut3570-sale-price-formatted-de-375', price);
    expect(errors).toEqual([]);
  });

  test('WHEN the sale price is unclear THEN nothing is saved and no invoice is issued', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const writes = await mockStoredSale(page);
    await openStoredSale(page);
    await type(page.getByLabel(sale.salePriceGross), '14.99.0');
    await expect(page.getByRole('alert').filter({ hasText: unclear.amount })).toBeVisible();
    await shot(page, testInfo, 'aut3570-sale-unclear-price-de-375', page.getByLabel(sale.salePriceGross));
    await page.getByRole('button', { name: sale.finalizeInvoice }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: sale.confirm.confirmLabel }).click();
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: sale.priceUnclear });
    await expect(toast).toHaveCSS('opacity', '1');
    await shot(page, testInfo, 'aut3570-sale-finalize-refused-de-375');
    expect(writes.sale).toEqual([]);
    expect(writes.finalized).toBe(0);
    expect(errors).toEqual([]);
  });

  test('WHEN the trade-in is typed with thousand dots THEN allowance, year and mileage are saved as typed', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const writes = await mockStoredSale(page);
    await openStoredSale(page);
    const form = page.getByRole('region', { name: tradeInCopy.title });
    await form.getByLabel(tradeInCopy.vin).fill('WVWZZZ1KZAW123456');
    await form.getByLabel(tradeInCopy.make).fill('Volkswagen');
    await form.getByLabel(tradeInCopy.model).fill('Golf');
    const year = form.getByLabel(tradeInCopy.year);
    await type(year, '2.019');
    await expect(form.getByRole('alert').filter({ hasText: unclear.year })).toBeVisible();
    await shot(page, testInfo, 'aut3570-tradein-unclear-year-de-375', year);
    await type(year, '2019');
    await type(form.getByLabel(tradeInCopy.mileage), '125.000');
    expect(writes.tradeIn).toEqual([]);
    await type(form.getByLabel(tradeInCopy.allowanceLabel), '7.500');

    await expectWheelAndArrowsIgnored(page, form.getByLabel(tradeInCopy.allowanceLabel), '7.500,00');
    await expectWheelAndArrowsIgnored(page, year, '2019');
    await expectWheelAndArrowsIgnored(page, form.getByLabel(tradeInCopy.mileage), '125.000');
    await expect.poll(() => writes.tradeIn.at(-1)).toMatchObject({ allowance: 7500, year: 2019, mileage: 125000 });
    await shot(page, testInfo, 'aut3570-tradein-formatted-de-375', form.getByLabel(tradeInCopy.allowanceLabel));
    expect(errors).toEqual([]);
  });
});

test.describe('Vehicle reservation deposit (AUT-3570)', () => {
  test('WHEN the deposit is unclear THEN it cannot be saved, and 1.500 is stored as 1500', async ({ page }, testInfo) => {
    const errors = trackErrors(page);
    const patches: Array<Record<string, unknown>> = [];
    await mockVehicle(page);
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/vehicle-1'), (route) => {
      if (route.request().method() === 'PATCH') patches.push(route.request().postDataJSON() as Record<string, unknown>);
      return json(route, VEHICLE);
    });
    await new AutoCorePage(page, VEHICLE.make).navigate('/vehicle-stock/vehicle-1');
    await page.getByRole('button', { name: reservation.reserve }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox').click();
    await page.getByText('Susi Sorglos').click();
    const deposit = dialog.getByLabel(reservation.deposit);
    await type(deposit, '1,500.00');
    await expect(dialog.getByRole('alert').filter({ hasText: unclear.amount })).toBeVisible();
    await expect(dialog.getByRole('button', { name: reservation.save })).toBeDisabled();
    await shot(page, testInfo, 'aut3570-reservation-unclear-deposit-de-375');

    await type(deposit, '1.500');
    await dialog.getByRole('radio', { name: reservation.methods.CASH }).check();
    // AUT-4688: cash needs the receipt of the external register.
    await dialog.getByLabel(reservation.receiptNumber).fill('B-1');
    await expectWheelAndArrowsIgnored(page, deposit, '1.500,00');
    await shot(page, testInfo, 'aut3570-reservation-deposit-formatted-de-375');
    await dialog.getByRole('button', { name: reservation.save }).click();
    await expect.poll(() => patches.at(-1)).toMatchObject({ reservation_deposit: 1500, reservation_deposit_receipt_number: 'B-1' });
    expect(errors).toEqual([]);
  });
});

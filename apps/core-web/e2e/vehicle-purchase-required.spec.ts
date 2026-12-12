import { test, expect } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage';
import { fillPurchaseBase, mockPurchaseBase, watchForErrors } from './utils/vehicle-purchase-mocks';
import { deVehicleStock } from '../src/test/de-vehicleStock';

/** AUT-1713: required fields are marked, the page names what is missing and asks before unsaved input is lost. */
const p = deVehicleStock.purchase;
const missingHint = (fields: string) => p.missingHint.replace('{{fields}}', fields);

async function openNew(page: import('@playwright/test').Page) {
  await mockPurchaseBase(page);
  await new AutoCorePage(page, p.title).navigate('/vehicle-stock/purchases/new');
}

test.describe('Vehicle purchase required fields (AUT-1713)', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('WHEN the form is open without a price THEN required fields are marked and the missing price is named', { tag: ['@golden-vehicle'] }, async ({
    page,
  }, testInfo) => {
    const problems = watchForErrors(page);
    await openNew(page);

    for (const label of [p.vendor, p.vin, p.make, p.model, p.purchasePrice]) {
      await expect(page.getByText(`${label} *`, { exact: true })).toBeVisible();
    }
    await expect(page.getByRole('status').filter({ hasText: missingHint(`${p.vendor}, ${p.vin}, ${p.make}, ${p.model}, ${p.year}, ${p.purchasePrice}`) })).toBeVisible();

    await fillPurchaseBase(page);
    await page.getByLabel(p.purchasePrice).fill('');
    const hint = page.getByRole('status').filter({ hasText: missingHint(p.purchasePrice) });
    await expect(hint).toBeVisible();
    await expect(page.getByText(`${p.purchasePrice} *`, { exact: true })).toBeVisible();
    // Tall viewport scrolled to the top: hint and marked price field fit without the fixed bars covering them.
    await page.setViewportSize({ width: 375, height: 1400 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await testInfo.attach('aut1713-purchase-missing-price-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    expect(problems).toEqual([]);
  });

  test('WHEN the Einbuchen button is grey THEN it names what is missing', { tag: ['@golden-vehicle'] }, async ({ page }, testInfo) => {
    await openNew(page);
    await fillPurchaseBase(page);
    await page.getByLabel(p.purchasePrice).fill('');

    const receive = page.getByRole('button', { name: p.receive });
    await expect(receive).toBeDisabled();
    await expect(receive).toHaveAccessibleDescription(missingHint(p.purchasePrice));
    await receive.locator('xpath=..').hover();
    await expect(page.getByRole('tooltip').filter({ hasText: missingHint(p.purchasePrice) })).toBeVisible();
    await testInfo.attach('aut1713-purchase-receive-reason-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN all required fields are filled THEN the hint is gone', async ({ page }, testInfo) => {
    await openNew(page);
    await fillPurchaseBase(page);
    await expect(page.getByRole('status').filter({ hasText: p.missingHint.split('{{')[0] })).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await testInfo.attach('aut1713-purchase-complete-no-hint-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN leaving with unsaved input THEN a dialog asks, and Stay keeps the input', { tag: ['@golden-vehicle'] }, async ({
    page,
  }, testInfo) => {
    const problems = watchForErrors(page);
    await openNew(page);
    await page.getByLabel(p.make).fill('Volkswagen');
    await page.getByRole('button', { name: p.backAria }).click();

    const dialog = page.getByRole('alertdialog');
    await expect(dialog.getByText(p.leave.title)).toBeVisible();
    await testInfo.attach('aut1713-purchase-leave-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
    await dialog.getByRole('button', { name: p.leave.stay }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/vehicle-stock\/purchases\/new/);
    await expect(page.getByLabel(p.make)).toHaveValue('Volkswagen');

    await page.getByRole('button', { name: p.backAria }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: p.leave.discard }).click();
    await expect(page).not.toHaveURL(/purchases\/new/);
    expect(problems).toEqual([]);
  });

  test('WHEN the form is complete but the year is too late THEN leaving still asks', { tag: ['@golden-vehicle'] }, async ({
    page,
  }, testInfo) => {
    await openNew(page);
    await fillPurchaseBase(page);
    await page.getByLabel(new RegExp(`^${p.year}`)).fill('2099');
    await expect(page.getByRole('alert').filter({ hasText: /2\d{3}/ })).toBeVisible();
    await page.getByRole('button', { name: p.backAria }).click();
    await expect(page.getByRole('alertdialog').getByText(p.leave.title)).toBeVisible();
    await testInfo.attach('aut1713-purchase-year-too-late-leave-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN the VIN is already in stock THEN leaving still asks', async ({ page }, testInfo) => {
    await mockPurchaseBase(page, 'vehicle-1');
    await new AutoCorePage(page, p.title).navigate('/vehicle-stock/purchases/new');
    await fillPurchaseBase(page);
    await page.getByLabel(p.vin).blur();
    await expect(page.getByText(p.vinInStock)).toBeVisible();
    await page.getByRole('button', { name: p.backAria }).click();
    await expect(page.getByRole('alertdialog').getByText(p.leave.title)).toBeVisible();
    await testInfo.attach('aut1713-purchase-vin-in-stock-leave-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });

  test('WHEN leaving an empty form THEN no dialog is shown', async ({ page }, testInfo) => {
    await openNew(page);
    await page.getByRole('button', { name: p.backAria }).click();
    await expect(page).not.toHaveURL(/purchases\/new/);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await testInfo.attach('aut1713-purchase-empty-leave-no-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});

test.describe('Vehicle purchase required fields on desktop (AUT-1713)', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('WHEN a sidebar link is clicked with unsaved input THEN the dialog asks first', async ({ page }, testInfo) => {
    await openNew(page);
    await page.getByLabel(p.make).fill('Volkswagen');
    await page.locator('a[href="/vehicle-stock"]').first().click();
    await expect(page.getByRole('alertdialog').getByText(p.leave.title)).toBeVisible();
    await expect(page).toHaveURL(/purchases\/new/);
    await testInfo.attach('aut1713-purchase-leave-dialog-link-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
});

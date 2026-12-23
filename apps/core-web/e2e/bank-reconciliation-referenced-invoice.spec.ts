import { expect, test, type Page } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }
import { bankTransaction, mockBankReconciliationApis } from './pom/bank-reconciliation-mocks'

const TX = bankTransaction({
  id: 'tx-ref-1',
  amount: '400.00',
  remitter_name: 'Andrea Steiner',
  reference_text: 'RE-2026-0009 Anzahlung',
  bank_ref: 'REF-REF-1',
})

const CREDITED = {
  invoiceId: 'inv-9',
  invoiceNumber: 'RE-2026-0009',
  reason: 'CREDITED',
  creditNoteNumbers: ['CN-2026-0001'],
}

function watchErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      errors.push(message.text())
    }
  })
  page.on('response', (response) => {
    if (response.url().includes('/api/bank-reconciliation') && response.status() >= 400) {
      errors.push(`${response.status()} ${response.url()}`)
    }
  })
  return errors
}

async function open(page: Page, referencedInvoices: unknown[]) {
  await page.addInitScript(() => {
    window.localStorage.setItem('e2e-bank-reconciliation-enabled', 'true')
  })
  await mockBankReconciliationApis(page, {
    transaction: TX,
    suggestions: [],
    referencedInvoices,
  })
  await page.goto('/finance/bank-reconciliation')
}

test.describe('Bank reconciliation referenced invoice (AUT-1317)', () => {
  test('credited invoice named in the reference shows reason and link (de, 1280)', async ({
    page,
  }, testInfo) => {
    const errors = watchErrors(page)
    await open(page, [CREDITED])
    const notice = page.locator('[data-referenced-invoices]')
    await expect(notice).toContainText(
      deFinance.bankReconciliation.referenced.reasons.CREDITED.replace('{{number}}', 'RE-2026-0009').replace(
        '{{creditNotes}}',
        'CN-2026-0001',
      ),
    )
    await expect(notice).toContainText(deFinance.bankReconciliation.referenced.refundHint)
    await expect(
      notice.getByRole('link', {
        name: deFinance.bankReconciliation.referenced.open,
      }),
    ).toHaveAttribute('href', '/sales/invoices/inv-9')
    await testInfo.attach('referenced-invoice-credited-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })

  test('notice is usable at 375px with 44px link', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await open(page, [CREDITED])
    await page.getByRole('option').first().click()
    const link = page.getByRole('link', {
      name: deFinance.bankReconciliation.referenced.open,
    })
    await link.scrollIntoViewIfNeeded()
    await expect(link).toBeVisible()
    expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    await testInfo.attach('referenced-invoice-credited-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('English copy', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
    await open(page, [{ ...CREDITED, reason: 'PAID', creditNoteNumbers: [] }])
    await expect(page.locator('[data-referenced-invoices]')).toContainText(
      enFinance.bankReconciliation.referenced.reasons.PAID.replace('{{number}}', 'RE-2026-0009'),
    )
    await expect(page.locator('[data-referenced-invoices]')).toContainText(
      enFinance.bankReconciliation.referenced.refundHint,
    )
    await testInfo.attach('referenced-invoice-paid-en-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  const NO_ACCESS = {
    invoiceId: null,
    invoiceNumber: 'RE-2026-0009',
    reason: 'NO_SITE_ACCESS',
    creditNoteNumbers: [],
  }

  for (const { language, copy, width } of [
    { language: 'de', copy: deFinance, width: 1280 },
    { language: 'de', copy: deFinance, width: 375 },
    { language: 'en', copy: enFinance, width: 1280 },
  ]) {
    test(`AUT-2923: invoice of an inaccessible site, hint without link (${language}, ${width})`, async ({
      page,
    }, testInfo) => {
      const errors = watchErrors(page)
      await page.setViewportSize({ width, height: 812 })
      await page.addInitScript((value) => window.localStorage.setItem('acp:ui-language', value), language)
      await open(page, [NO_ACCESS])
      if (width === 375) await page.getByRole('option').first().click()
      const notice = page.locator('[data-referenced-invoices]')
      await notice.scrollIntoViewIfNeeded()
      await expect(notice).toContainText(
        copy.bankReconciliation.referenced.reasons.NO_SITE_ACCESS.replace('{{number}}', 'RE-2026-0009'),
      )
      await expect(notice).not.toContainText(copy.bankReconciliation.referenced.refundHint)
      await expect(notice.getByRole('link')).toHaveCount(0)
      await testInfo.attach(`referenced-invoice-no-site-access-${language}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  }

  test('empty state: no notice without referenced invoices', async ({ page }, testInfo) => {
    await open(page, [])
    await expect(page.getByText(deFinance.bankReconciliation.noSuggestions)).toBeVisible()
    await expect(page.locator('[data-referenced-invoices]')).toHaveCount(0)
    await testInfo.attach('referenced-invoice-none-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

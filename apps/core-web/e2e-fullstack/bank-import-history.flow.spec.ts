import { expect, test } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { seedBankReconciliationScenario } from './bank-reconciliation.flow.support.ts'
import { loadE2eFullstackFixture } from './fixture.ts'
import { gotoWithReadySession } from './harness.ts'

function camtXml(iban: string, bookingDate: string): Buffer {
  return Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.02"><BkToCstmrStmt><Stmt>
<Id>STMT-GAP-${Date.now()}</Id><Acct><Id><IBAN>${iban}</IBAN></Id></Acct>
<Ntry><Amt Ccy="EUR">15.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts>BOOK</Sts>
<BookgDt><Dt>${bookingDate}</Dt></BookgDt><AcctSvcrRef>REF-GAP-${Date.now()}</AcctSvcrRef></Ntry>
</Stmt></BkToCstmrStmt></Document>`,
    'utf8',
  )
}

test.describe('Bank statement import history (AUT-1326)', () => {
  test('header shows the latest statement; an upload with a booking gap updates it and warns; drawer lists imports', async ({
    page,
    request,
  }, testInfo) => {
    const fixture = loadE2eFullstackFixture()
    const scenario = await seedBankReconciliationScenario(request, fixture)

    await gotoWithReadySession(page, '/finance/bank-reconciliation')
    const rows = page.getByTestId('bank-import-account')
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText(deFinance.bankReconciliation.imports.last)
    await expect(page.getByTestId('bank-import-gap')).toHaveCount(0)
    await testInfo.attach('bank-import-header-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    const entitiesRes = await request.get(`${scenario.apiBase}/legal-entities`, { headers: scenario.headers })
    const entities = (await entitiesRes.json()) as Array<{ iban?: string | null }>
    const iban = entities.find((e) => e.iban)?.iban ?? ''
    const later = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10)

    await page.getByLabel(deFinance.bankReconciliation.aria.uploadInput).setInputFiles({
      name: 'gap.xml',
      mimeType: 'application/xml',
      buffer: camtXml(iban, later),
    })
    await expect(page.getByTestId('bank-import-gap')).toBeVisible()
    await expect(page.getByTestId('bank-import-gap')).toContainText(deFinance.bankReconciliation.imports.gapHint)
    await testInfo.attach('bank-import-gap-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: deFinance.bankReconciliation.imports.history }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByTestId('bank-import-history-item')).toHaveCount(2)
    await testInfo.attach('bank-import-history-drawer-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(dialog.getByTestId('bank-import-history-item').first()).toBeVisible()
    await testInfo.attach('bank-import-history-drawer-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

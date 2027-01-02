import { expect, test } from './fixtures/test'
import { mockCursorList } from './utils/cursor-list-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import { openReceiptRoleFlow, RECEIPT } from './utils/receipt-role-flow'

/** AUT-871: an admin creates a receipt-only role, assigns it, and the member sees only stock receipt actions. */
test(
  'WHEN an admin assigns a new receipt-only role THEN the member sees only the stock receipt actions',
  { tag: ['@golden-auth'] },
  async ({ page }, testInfo) => {
    const writes = await openReceiptRoleFlow(page)

    await page.getByRole('tab', { name: 'Rollen' }).click()
    await expect(page.getByRole('button', { name: /Verkauf/ })).toBeVisible()
    await expectNoPageScroll(page)
    await testInfo.attach('roles-list-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('button', { name: 'Neue Rolle' }).click()
    const editor = page.getByRole('dialog')
    await editor.getByRole('radio', { name: 'Aus Vorlage' }).check()
    await editor.getByRole('combobox', { name: 'Vorlage' }).click()
    await page.getByRole('option', { name: 'Teile und Lager' }).click()
    await expect(editor.getByLabel('Name')).toHaveValue('Teile und Lager')
    await expect(editor.getByText('Für alle, die Teile bestellen, lagern und verkaufen.')).toBeVisible()
    await expect(editor.getByRole('button', { name: /Lager & Teile/ })).toContainText('2 sensibel')
    await expectNoPageScroll(page)
    await testInfo.attach('role-from-template-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    // Back to an empty role: the template's rights and name are gone.
    await editor.getByRole('radio', { name: 'Leer beginnen' }).check()
    await editor.getByLabel('Name').fill('Wareneingang')
    await editor.getByRole('button', { name: /Einkauf/ }).click()
    await editor.getByRole('checkbox', { name: 'Bestellungen ansehen' }).click()
    await editor.getByRole('checkbox', { name: 'Wareneingang zur Bestellung buchen' }).click()
    await editor.getByRole('button', { name: /Lager & Teile/ }).click()
    await editor.getByRole('checkbox', { name: 'Lagerbestand ansehen' }).click()
    // Closed again, so the picture shows the areas and their counts.
    await editor.getByRole('button', { name: /Lager & Teile/ }).click()
    await editor.getByRole('button', { name: /Einkauf/ }).click()
    await expectNoPageScroll(page)
    await testInfo.attach('roles-editor-receipt-role-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await editor.getByRole('button', { name: 'Speichern' }).click()
    await expect(page.getByText('Rolle gespeichert.')).toBeVisible()
    await expect(editor).toHaveCount(0)

    await page.getByRole('button', { name: /Wareneingang/ }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Archivieren' }).click()
    await expect(page.getByRole('alertdialog')).toContainText('Rolle „Wareneingang“ archivieren?')
    await testInfo.attach('roles-archive-confirm-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByRole('alertdialog').getByRole('button', { name: 'Abbrechen' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Abbrechen' }).click()

    await page.getByRole('tab', { name: 'Mitglieder' }).click()
    await page.locator('[data-table-row="true"]').filter({ hasText: 'Rosa Lager' }).click()
    const sheet = page.getByRole('dialog')
    await sheet.getByRole('checkbox', { name: 'Wareneingang' }).click()
    await expect(sheet.getByText('Rechte: 0 → 3')).toBeVisible()
    await sheet.getByRole('button', { name: 'Rollen speichern' }).scrollIntoViewIfNeeded()
    await expectNoPageScroll(page)
    await testInfo.attach('roles-member-assignment-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await sheet.getByRole('button', { name: 'Rollen speichern' }).click()
    await expect(page.getByText('Rollen gespeichert.')).toBeVisible()
    await sheet.getByRole('button', { name: 'Schließen' }).click()

    await page.getByRole('tab', { name: 'Rollen' }).click()
    await page.getByRole('button', { name: /Wareneingang/ }).click()
    const edit = page.getByRole('dialog')
    await edit.getByRole('button', { name: /Lager & Teile/ }).click()
    await edit.getByRole('checkbox', { name: 'Lagerbestand ansehen' }).click()
    await edit.getByRole('button', { name: 'Speichern' }).click()
    const confirm = page.getByRole('alertdialog')
    await expect(confirm).toContainText('Änderung für 1 Mitglied')
    await expect(confirm).toContainText('rosa@werkstatt.example')
    await testInfo.attach('roles-affected-members-confirm-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await confirm.getByRole('button', { name: 'Abbrechen' }).click()

    await expect.poll(() => writes.map((write) => write.path)).toEqual(['create', 'assign'])
    expect(writes[0].body).toEqual({
      name: 'Wareneingang',
      permissionIds: RECEIPT,
    })
    expect(writes[1].body).toMatchObject({
      assignments: [{ roleId: 'role-receipt', siteId: null }],
    })

    // The member's own session, with the permissions the role carries (the API derives them: tenant-roles e2e).
    await page.evaluate((permissions) => {
      window.localStorage.setItem('e2e-permissions-override', JSON.stringify(permissions))
    }, RECEIPT)
    await mockCursorList(page, { path: '/api/purchase-orders', rows: [] })
    await page.goto('/purchase-orders')
    await expect(page.getByRole('link', { name: 'Lieferung einbuchen' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Bestellung', exact: true })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Ware ohne Bestellung' })).toHaveCount(0)
    await testInfo.attach('roles-receipt-member-actions-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  },
)

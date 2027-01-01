import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { ImportJobRow } from '@/api/imports'
import { changeUiLanguage, i18n } from '@/lib/i18n'
import deErrorsBundle from '../../../../../../locales/de/errors.json'
import enErrors from '../../../../../../locales/en/errors.json'
import deEnumsBundle from '../../../../../../locales/de/enums.json'
import enEnums from '../../../../../../locales/en/enums.json'
import deSettings from '../../../../../../locales/de/settings.json'

import type { SameCustomerChoice } from './data-import-email-match'
import { DataImportDryRunRows } from './data-import-dry-run-rows'
import type { ImportEntityTypeUi } from './import-field-labels'

const de = deSettings.dataImport.dryRun.emailMatch

function row(rowNo: number, normalized: Record<string, unknown> | null): ImportJobRow {
  return {
    row_no: rowNo,
    action: 'CREATE',
    external_id: `ext-${rowNo}`,
    entity_id: null,
    errors: [],
    warnings: [],
    normalized,
  } as unknown as ImportJobRow
}

function renderRows(
  entityType: ImportEntityTypeUi,
  rows: ImportJobRow[],
  sameCustomer?: SameCustomerChoice,
) {
  render(
    <DataImportDryRunRows
      rows={rows}
      isLoading={false}
      entityType={entityType}
      thresholdPercent={10}
      acceptAllPriceJumps={false}
      acceptedRowNumbers={[]}
      onToggleRowAcceptance={() => undefined}
      sameCustomer={sameCustomer}
    />,
  )
}

describe('DataImportDryRunRows labor codes', () => {
  it('shows the prefixed code of make-scoped labor rows only', () => {
    renderRows('LABOR_OPERATION', [
      row(1, { make: 'Example Make', code: 'EX-A1' }),
      row(2, { code: 'AW-100' }),
    ])
    expect(screen.getByTestId('dry-run-code-1').textContent).toBe('EX-A1')
    expect(screen.queryByTestId('dry-run-code-2')).toBeNull()
  })

  it('shows no code for other entity types', () => {
    renderRows('CUSTOMER', [row(1, { make: 'Example Make', code: 'EX-A1' })])
    expect(screen.queryByTestId('dry-run-code-1')).toBeNull()
  })
})

describe('DataImportDryRunRows after an aborted import (AUT-3479)', () => {
  const rows = [
    { ...row(1, null), entity_id: 'vehicle-1' },
    row(2, null),
    { ...row(3, null), action: 'UPDATE', entity_id: 'vehicle-3' },
  ] as unknown as ImportJobRow[]

  function renderVehicleRows(markCreated: boolean) {
    render(
      <DataImportDryRunRows
        rows={rows}
        isLoading={false}
        entityType="VEHICLE"
        thresholdPercent={10}
        acceptAllPriceJumps={false}
        acceptedRowNumbers={[]}
        onToggleRowAcceptance={() => undefined}
        markCreated={markCreated}
      />,
    )
  }

  it('marks which planned new records were written', () => {
    renderVehicleRows(true)
    expect(screen.getByTestId('import-row-state-1').textContent).toBe('Angelegt')
    expect(screen.getByTestId('import-row-state-2').textContent).toBe('Nicht angelegt')
    expect(screen.queryByTestId('import-row-state-3')).toBeNull()
  })

  it('marks nothing outside an aborted import', () => {
    renderVehicleRows(false)
    expect(screen.queryByTestId('import-row-state-1')).toBeNull()
  })
})

describe('DataImportDryRunRows shared email (AUT-3476)', () => {
  it('shows old and new name of a renamed customer and no choice', () => {
    renderRows('CUSTOMER', [row(1, { name_change: { from: 'Anna Mayr', to: 'Anne Mayr' } })])
    expect(screen.getByTestId('dry-run-name-change-1').textContent).toContain('Anna Mayr → Anne Mayr')
    expect(screen.queryByRole('radio')).toBeNull()
  })

  it('shows nothing extra for a row without a shared email or rename', () => {
    renderRows('CUSTOMER', [row(1, {})])
    expect(screen.queryByTestId('dry-run-email-match-1')).toBeNull()
    expect(screen.queryByTestId('dry-run-name-change-1')).toBeNull()
  })
})

describe('DataImportDryRunRows customer on a shared address (AUT-4311)', () => {
  const warned = (normalized: Record<string, unknown>) =>
    ({
      ...row(1, normalized),
      warnings: [{ code: 'CUSTOMER_EMAIL_IN_USE', field: 'email' }],
    }) as unknown as ImportJobRow

  it.each([
    ['de', deErrorsBundle],
    ['en', enErrors],
  ] as const)('WHEN the row names no other holder THEN the cell shows the warning in %s', async (language, bundle) => {
    await changeUiLanguage(language)
    renderRows('CUSTOMER', [warned({})])

    expect(screen.getByRole('table').textContent).toContain(bundle.codes.CUSTOMER_EMAIL_IN_USE)
    await changeUiLanguage('de')
  })

  it('WHEN the row names the holder THEN the hint replaces the warning', () => {
    renderRows('CUSTOMER', [warned({ email_match: { name: 'Anna Mayr', selectable: false } })])

    expect(screen.getByTestId('dry-run-email-match-1')).toBeInTheDocument()
    expect(screen.getByRole('table').textContent).not.toContain(deErrorsBundle.codes.CUSTOMER_EMAIL_IN_USE)
  })
})

describe('DataImportDryRunRows supplier e-mail (AUT-3705)', () => {
  const match = {
    email_match: { name: 'Teile Müller GmbH', account_number: '70001', selectable: true },
    name_change: { from: 'Teile Müller GmbH', to: 'Ganz andere Firma KG' },
  }

  it('names the holder with its account number and offers the supplier choice', () => {
    const onChange = vi.fn()
    renderRows('VENDOR', [row(1, match)], { rowNumbers: [], onChange, renames: true })

    const hint = screen.getByTestId('dry-run-email-match-1')
    expect(hint.textContent).toContain('Teile Müller GmbH (70001)')
    expect(screen.getByRole('radio', { name: de.own_vendor })).toBeChecked()
    expect(screen.getByTestId('dry-run-name-change-1').textContent).toContain(
      'Teile Müller GmbH → Ganz andere Firma KG',
    )
    fireEvent.click(screen.getByRole('radio', { name: de.same_vendor }))
    expect(onChange).toHaveBeenCalledWith(1, true)
  })
})

describe('DataImportDryRunRows labor hours', () => {
  it('shows the time of labor rows in hours, so a wrong unit is noticed', () => {
    renderRows('LABOR_OPERATION', [
      row(1, { standard_hours: 1.5, standard_aw: 15 }),
      row(2, null),
    ])
    expect(screen.getByTestId('dry-run-hours-1').textContent).toBe('1,5 Std.')
    expect(screen.queryByTestId('dry-run-hours-2')).toBeNull()
  })
})

describe('DataImportDryRunRows fraction on a piece item (AUT-4305)', () => {
  const fractionRow = {
    ...row(3, null),
    action: 'ERROR',
    errors: [
      {
        code: 'IMPORT_QUANTITY_NOT_WHOLE',
        field: 'quantity',
        message: 'x',
        params: { row: '3', sku: 'OIL-5W30', unit: 'Stk', quantity: '4.5' },
      },
    ],
  } as unknown as ImportJobRow

  it.each([
    ['de', 'Zeile 3, SKU OIL-5W30: Menge 4,5 ist keine ganze Zahl, Einheit Stk wird in Stück geführt.'],
    ['en', 'Row 3, SKU OIL-5W30: quantity 4.5 is not a whole number, unit Stk is counted in pieces.'],
  ])('names row, SKU, unit and quantity in %s', async (language, text) => {
    i18n.addResourceBundle('en', 'errors', enErrors, true, true)
    await i18n.changeLanguage(language)
    // API-only jobs are opened with the wizard's default entity type.
    renderRows('CUSTOMER', [fractionRow])
    expect(screen.getByText(text, { exact: false }).textContent).not.toContain('importField')
    await i18n.changeLanguage('de')
  })
})

describe('DataImportDryRunRows amounts above the limit', () => {
  it.each([
    ['de', deErrorsBundle, deEnumsBundle],
    ['en', enErrors, enEnums],
  ])('names reason and field of a legacy amount in %s', async (locale, errors, enums) => {
    await changeUiLanguage(locale as 'de' | 'en')
    const issue = { code: 'IMPORT_AMOUNT_OUT_OF_RANGE', field: 'original_amount' }
    renderRows('CUSTOMER', [{ ...row(1, null), action: 'ERROR', errors: [issue] } as unknown as ImportJobRow])
    const text = screen.getByRole('table').textContent
    expect(text).toContain(errors.codes.IMPORT_AMOUNT_OUT_OF_RANGE)
    expect(text).toContain(`(${enums.importAmountField.original_amount})`)
    await changeUiLanguage('de')
  })

  it.each([
    ['de', deErrorsBundle, deEnumsBundle],
    ['en', enErrors, enEnums],
  ])('names the sign and the field of a negative legacy total in %s', async (locale, errors, enums) => {
    await changeUiLanguage(locale as 'de' | 'en')
    const issue = { code: 'IMPORT_LEGACY_NEGATIVE_TOTAL', field: 'net_total' }
    renderRows('CUSTOMER', [{ ...row(1, null), warnings: [issue] } as unknown as ImportJobRow])
    const text = screen.getByRole('table').textContent
    expect(text).toContain(errors.codes.IMPORT_LEGACY_NEGATIVE_TOTAL)
    expect(text).toContain(`(${enums.importAmountField.net_total})`)
    expect(text).not.toContain('importField')
    await changeUiLanguage('de')
  })
})

describe('DataImportDryRunRows supplier offer (AUT-4367)', () => {
  it('WHEN a row changes only the supplier article THEN it is marked, a part price row is not', async () => {
    await changeUiLanguage('de')
    render(
      <DataImportDryRunRows
        rows={[row(1, { price_scope: 'SUPPLIER_ONLY' }), row(2, { price_scope: 'PART' })]}
        isLoading={false}
        entityType="SUPPLIER_PRICE_LIST"
        thresholdPercent={20}
        acceptAllPriceJumps={false}
        acceptedRowNumbers={[]}
        onToggleRowAcceptance={() => undefined}
      />,
    )

    expect(screen.getAllByText(deSettings.dataImport.dryRun.offerOnlyBadge)).toHaveLength(1)
  })
})

describe('DataImportDryRunRows opening of another date (AUT-4482)', () => {
  const issue = { code: 'IMPORT_OPENING_OTHER_CUTOVER_DATE', message: 'x', params: { date: '2026-03-01' } }
  const refused = { ...row(1, null), action: 'ERROR', errors: [issue] } as unknown as ImportJobRow

  it.each([
    ['de', 'schon einen Anfangsbestand vom 2026-03-01'],
    ['en', 'already have an opening stock of 2026-03-01'],
  ])('names the earlier date in %s', async (language, expected) => {
    i18n.addResourceBundle('en', 'errors', enErrors, true, true)
    await i18n.changeLanguage(language)
    renderRows('CUSTOMER', [refused])
    const text = screen.getByRole('table').textContent
    expect(text).toContain(expected)
    await i18n.changeLanguage('de')
  })
})

describe('DataImportDryRunRows supplier look-alikes (AUT-3718)', () => {
  const warned = {
    ...row(1, null),
    warnings: [
      { code: 'IMPORT_VENDOR_SAME_NAME', field: 'name', params: { name: 'Teile Müller' } },
      { code: 'IMPORT_VENDOR_SAME_IBAN', field: 'iban', params: { name: 'Teile Müller' } },
      { code: 'IMPORT_VENDOR_BANK_NOT_CHANGED', field: 'iban' },
    ],
  } as unknown as ImportJobRow

  it.each([
    ['de', deErrorsBundle],
    ['en', enErrors],
  ] as const)('names the other supplier in %s', async (language, bundle) => {
    await changeUiLanguage(language)
    renderRows('VENDOR', [warned])

    const text = screen.getByRole('table').textContent
    for (const code of ['IMPORT_VENDOR_SAME_NAME', 'IMPORT_VENDOR_SAME_IBAN'] as const) {
      expect(text).toContain(bundle.codes[code].replace('{{name}}', 'Teile Müller'))
    }
    expect(text).toContain(bundle.codes.IMPORT_VENDOR_BANK_NOT_CHANGED)
    await changeUiLanguage('de')
  })
})

describe('DataImportDryRunRows plate warnings (AUT-3490)', () => {
  const warned = {
    ...row(1, null),
    warnings: [
      { code: 'IMPORT_PLATE_IN_USE', params: { plate: 'W 123UA', vehicle: 'VW Golf', vin: 'TESTVIN' } },
      { code: 'IMPORT_PLATE_IN_USE_NO_VIN', params: { plate: 'W 1AB', vehicle: 'Audi A4' } },
      { code: 'IMPORT_DUPLICATE_PLATE_IN_FILE', params: { plate: 'W 5555A', row: '2' } },
    ],
  } as unknown as ImportJobRow

  it.each([
    [
      'de',
      [
        'Kennzeichen W 123UA gehört schon zu VW Golf (FIN TESTVIN).',
        'Kennzeichen W 1AB gehört schon zu Audi A4 (ohne FIN).',
        'Kennzeichen W 5555A steht auch in Zeile 2.',
      ],
    ],
    [
      'en',
      [
        'License plate W 123UA already belongs to VW Golf (VIN TESTVIN).',
        'License plate W 1AB already belongs to Audi A4 (no VIN).',
        'License plate W 5555A is also on row 2.',
      ],
    ],
  ] as const)('names the plate and the other vehicle or row (%s)', async (language, texts) => {
    await changeUiLanguage(language)
    render(
      <DataImportDryRunRows
        rows={[warned]}
        isLoading={false}
        entityType="VEHICLE"
        thresholdPercent={10}
        acceptAllPriceJumps={false}
        acceptedRowNumbers={[]}
        onToggleRowAcceptance={() => undefined}
      />,
    )
    for (const text of texts) {
      expect(screen.getByRole('table').textContent).toContain(text)
    }
    await changeUiLanguage('de')
  })
})

describe('DataImportDryRunRows readable records (AUT-3482)', () => {
  const update = {
    ...row(1, { first_name: 'Anna', last_name: 'Größl', type: 'PRIVATE', customer_id: 'internal' }),
    action: 'UPDATE',
    record_label: 'Anna Größl',
    changes: [{ field: 'last_name', old: 'Groessl', new: 'Größl' }],
  } as unknown as ImportJobRow

  it.each([
    ['de', 'Aktualisieren', 'Nachname: Groessl → Größl', 'Datensatz'],
    ['en', 'Update', 'Last name: Groessl → Größl', 'Record'],
  ] as const)('WHEN a row is an update THEN name, action and change show in %s', async (...expected) => {
    const [language, action, change, column] = expected
    await changeUiLanguage(language)
    renderRows('CUSTOMER', [update])

    expect(screen.getByRole('columnheader', { name: column })).toBeInTheDocument()
    expect(screen.getByText(action)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Anna Größl' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByTestId('dry-run-changes-1').textContent).toBe(change)
    await changeUiLanguage('de')
  })

  it.each([
    ['PART_SITE_HISTORY', 'last_issue_date', '2021-03-14', 'Letzter Abgang: 14.03.2021 → —'],
    ['PART_SITE_MONTHLY_QUANTITY', 'quantity', '12.000', 'Abgang: 12 → —'],
  ] as const)('WHEN a %s row removes %s THEN the removal shows as a change', (type, field, old, expected) => {
    renderRows(type, [{ ...row(1, { [field]: null }), action: 'UPDATE', changes: [{ field, old, new: null }] } as unknown as ImportJobRow])

    expect(screen.getByTestId('dry-run-changes-1').textContent).toBe(expected)
  })

  it.each([
    ['CREATE', 'Neu'],
    ['SKIP', 'Überspringen'],
    ['ERROR', 'Fehler'],
  ])('WHEN the action is %s THEN it reads %s', (action, label) => {
    renderRows('CUSTOMER', [{ ...row(1, null), action } as ImportJobRow])
    expect(screen.getByText(label)).toBeInTheDocument()
    expect(screen.queryByText(action)).toBeNull()
  })

  it('WHEN the record is clicked THEN all read values show with column names', () => {
    renderRows('CUSTOMER', [update])
    fireEvent.click(screen.getByRole('button', { name: 'Anna Größl' }))

    const values = screen.getByTestId('dry-run-values-1').textContent
    expect(values).toContain('NachnameGrößl')
    expect(values).toContain('TypPrivat')
    expect(values).not.toContain('internal')
    fireEvent.click(screen.getByRole('button', { name: 'Anna Größl' }))
    expect(screen.queryByTestId('dry-run-values-1')).toBeNull()
  })

  it('WHEN a row has no name and no values THEN the row number names it', () => {
    renderRows('CUSTOMER', [row(1, null)])
    fireEvent.click(screen.getByRole('button', { name: 'Zeile 1' }))
    expect(screen.getByText('Keine gelesenen Werte')).toBeInTheDocument()
  })

  it('WHEN a price list row changes a price THEN cost and retail stand in the row', () => {
    const priceRow = {
      ...row(1, { supplier_article_no: 'A-1', cost_price: 12.5, retail_price: 125000 }),
      action: 'UPDATE',
      record_label: 'Filter · A-1',
      changes: [{ field: 'cost_price', old: 10, new: 12.5 }],
    } as unknown as ImportJobRow
    render(
      <DataImportDryRunRows
        rows={[priceRow]}
        isLoading={false}
        entityType="SUPPLIER_PRICE_LIST"
        thresholdPercent={20}
        acceptAllPriceJumps={false}
        acceptedRowNumbers={[]}
        onToggleRowAcceptance={() => undefined}
      />,
    )

    const prices = screen.getByTestId('dry-run-prices-1').textContent?.replace(/\u00a0/g, ' ')
    expect(prices).toContain('EK € 10,00 → € 12,50')
    expect(prices).toContain('VK € 125.000,00')
    expect(screen.queryByTestId('dry-run-changes-1')).toBeNull()
  })
})

describe('DataImportDryRunRows read values of other types (AUT-3482 review)', () => {
  function readValues(entityType: ImportEntityTypeUi, normalized: Record<string, unknown>) {
    render(
      <DataImportDryRunRows
        rows={[row(1, normalized)]}
        isLoading={false}
        entityType={entityType}
        thresholdPercent={10}
        acceptAllPriceJumps={false}
        acceptedRowNumbers={[]}
        onToggleRowAcceptance={() => undefined}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /Zeile 1|Row 1/ }))
    return screen.getByTestId('dry-run-values-1').textContent!.replace(/\u00a0/g, ' ')
  }

  it('WHEN lazy namespaces are not loaded THEN codes still read as words', () => {
    const lazy = ['inventory', 'vehicleStock', 'finance']
    const bundles = lazy.map((ns) => i18n.getResourceBundle('de', ns) as object)
    lazy.forEach((ns) => i18n.removeResourceBundle('de', ns))
    try {
      const text = readValues('TYRE_SET', { rim_type: 'ALLOY', unit: 'pcs' })
      expect(text).toContain('Alufelge')
      expect(text).not.toContain('ALLOY')
    } finally {
      lazy.forEach((ns, index) => i18n.addResourceBundle('de', ns, bundles[index], true, true))
    }
  })

  it.each([
    ['PART', { sku: 'S1', brand_id: 17, revenue_group_id: 4 }, ['17', 'Erlösgruppe']],
    ['LABOR_OPERATION', { code: 'A1', category_id: 'uuid-1', category_name: 'Bremsen' }, ['uuid-1']],
  ] as const)('WHEN a %s row carries internal ids THEN they are not shown', (type, normalized, hidden) => {
    const text = readValues(type, normalized)
    for (const value of hidden) expect(text).not.toContain(value)
  })

  it.each([
    ['VEHICLE_STOCK_OPENING', { purchase_price: '12500.00' }, '€ 12.500,00'],
    ['LEGACY_OPEN_ITEM', { original_amount: '1200.50' }, '€ 1.200,50'],
    ['VEHICLE_STOCK_OPENING', { net_value: '10416.67' }, '€ 10.416,67'],
    ['CUSTOMER', { quantity: '4.000' }, 'Menge4'],
    ['PART_SITE_SETTING', { min_stock: '4.000', refill_to: null }, 'Mindestbestand4'],
    ['PART_SITE_SETTING', { min_stock: 2, refill_to: 2.5 }, 'Auffüllen auf2,5'],
    ['PART_SITE_HISTORY', { last_issue_date: '2021-03-14' }, 'Letzter Abgang14.03.2021'],
    ['PART_SITE_MONTHLY_QUANTITY', { month: '2026-11' }, 'Monat11/2026'],
    ['PART_SITE_MONTHLY_QUANTITY', { quantity: '-3.000' }, 'Abgang-3'],
    ['PART_SITE_MONTHLY_QUANTITY', { part_number: '2026-11' }, 'Artikelnummer2026-11'],
    ['CUSTOMER', { name: '1987-43-2123' }, '1987-43-2123'],
  ] as const)('WHEN a %s row sends %j THEN it reads %s', (type, normalized, expected) => {
    expect(readValues(type, normalized)).toContain(expected)
    expect(document.body.textContent).not.toContain('4.000')
  })

  it.each([
    [
      'de',
      'TYRE_SET',
      { season: 'WINTER', rim_type: 'ALLOY', status: 'IN_STORAGE' },
      ['Winter', 'Alufelge', 'Eingelagert'],
    ],
    ['en', 'TYRE_SET', { season: 'WINTER', rim_type: 'ALLOY', status: 'IN_STORAGE' }, ['Winter', 'Alloy', 'In Storage']],
    [
      'de',
      'VEHICLE_STOCK_OPENING',
      { inventory_role: 'USED', tax_basis: 'DEALER_MARGIN' },
      ['Gebrauchtwagen', 'Händler, Differenzbesteuerung'],
    ],
    ['en', 'VEHICLE_STOCK_OPENING', { inventory_role: 'USED' }, ['Used']],
    ['de', 'VEHICLE_STOCK_OPENING_COST', { category: 'PAINT' }, ['Kostenart', 'Lackierer']],
    ['en', 'VEHICLE_STOCK_OPENING_COST', { category: 'PAINT' }, ['Paint shop']],
    ['de', 'LEGACY_OPEN_ITEM', { item_type: 'CREDIT_MEMO' }, ['Belegart', 'Gutschrift']],
    ['en', 'LEGACY_OPEN_ITEM', { item_type: 'CREDIT_MEMO' }, ['Credit memo']],
    ['de', 'PART', { unit: 'pcs' }, ['Einheit', 'Stk.']],
    ['de', 'SUPPLIER_PRICE_LIST', { unit: 'set' }, ['Satz']],
    ['en', 'PART', { unit: 'pcs' }, ['Unit', 'pcs']],
    ['de', 'PART', { unit: 'Fass' }, ['Fass']],
  ] as const)('WHEN a %s row of %s carries codes THEN they read as words', async (language, type, normalized, words) => {
    await changeUiLanguage(language)
    const text = readValues(type, normalized)
    for (const word of words) expect(text).toContain(word)
    for (const code of Object.values<string>(normalized)) {
      if (!(words as readonly string[]).includes(code)) expect(text).not.toContain(code)
    }
    await changeUiLanguage('de')
  })
})

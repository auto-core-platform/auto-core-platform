// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  CUSTOMER_IMPORT_FIELDS,
  LABOR_OPERATION_IMPORT_FIELDS,
  LEGACY_OPEN_ITEM_IMPORT_FIELDS,
  PART_IMPORT_FIELDS,
  SUPPLIER_PRICE_LIST_IMPORT_FIELDS,
  TYRE_SET_IMPORT_FIELDS,
  VEHICLE_IMPORT_FIELDS,
  VENDOR_IMPORT_FIELDS,
  getImportFieldsForEntity,
} from './import-field-labels'
import {
  constrainMappingToCsvHeaders,
  suggestColumnMapping,
  validateRequiredMappings,
} from './import-mapping-suggest'

describe('import mapping suggest', () => {
  it('maps every column of the German and the canonical open item file (AUT-2967)', () => {
    const german = [
      'Posten-Nr', 'Beleg-Nr', 'Kunden-Nr', 'Gesellschaft', 'Standort-Code', 'Belegart', 'Belegnummer', 'Belegdatum',
      'Fälligkeit', 'Währung', 'Ursprungsbetrag', 'Restbetrag', 'Stichtag', 'Raten (JSON)', 'Aufbewahrungssperre',
    ]
    const canonical = LEGACY_OPEN_ITEM_IMPORT_FIELDS.map((field) => field.key)
    for (const headers of [german, canonical]) {
      const mapping = suggestColumnMapping(headers, 'LEGACY_OPEN_ITEM', LEGACY_OPEN_ITEM_IMPORT_FIELDS)
      expect(canonical.map((key) => mapping[key])).toEqual(headers)
    }
  })

  it('auto-suggests mixed German header aliases from a pilot-style CSV', () => {
    const headers = ['Kunden-Nr', 'Firma', 'Mail', 'Tel', 'Ust-ID', 'Zip']
    const mapping = suggestColumnMapping(headers, 'CUSTOMER', CUSTOMER_IMPORT_FIELDS)

    expect(mapping).toEqual({
      external_id: 'Kunden-Nr',
      company_name: 'Firma',
      email: 'Mail',
      phone: 'Tel',
      vat_id: 'Ust-ID',
      address_zip: 'Zip',
    })
  })

  it('auto-suggests German and English customer headers', () => {
    const headers = ['Kunden-Nr', 'Vorname', 'Last Name', 'E-Mail', 'UID']
    const mapping = suggestColumnMapping(headers, 'CUSTOMER', CUSTOMER_IMPORT_FIELDS)

    expect(mapping.external_id).toBe('Kunden-Nr')
    expect(mapping.first_name).toBe('Vorname')
    expect(mapping.last_name).toBe('Last Name')
    expect(mapping.email).toBe('E-Mail')
    expect(mapping.vat_id).toBe('UID')
  })

  it('maps vehicle external_id to Fahrzeug-Nr when Kunden-Nr appears first', () => {
    const headers = ['Kunden-Nr', 'Fahrzeug-Nr', 'Marke', 'Modell', 'Baujahr']
    const mapping = suggestColumnMapping(headers, 'VEHICLE', VEHICLE_IMPORT_FIELDS)

    expect(mapping.external_id).toBe('Fahrzeug-Nr')
    expect(mapping.owner_customer_external_id).toBe('Kunden-Nr')
  })

  it('maps owner_customer_external_id from English Owner customer number header', () => {
    const headers = ['Owner customer number', 'Vehicle number', 'Make', 'Model', 'Year']
    const mapping = suggestColumnMapping(headers, 'VEHICLE', VEHICLE_IMPORT_FIELDS)

    expect(mapping.owner_customer_external_id).toBe('Owner customer number')
    expect(mapping.external_id).toBe('Vehicle number')
  })

  it('auto-suggests labor operation columns from German labor CSV', () => {
    const mapping = suggestColumnMapping(
      [
        'Arbeitswert-Nr',
        'AW-Code',
        'Beschreibung',
        'Vorgabezeit (Std.)',
        'Stundensatz',
        'Kategorie',
        'Marke',
        'Modell',
      ],
      'LABOR_OPERATION',
      LABOR_OPERATION_IMPORT_FIELDS,
    )
    expect(mapping).toEqual({
      external_id: 'Arbeitswert-Nr',
      code: 'AW-Code',
      description: 'Beschreibung',
      standard_aw: 'Vorgabezeit (Std.)',
      hourly_rate: 'Stundensatz',
      category_name: 'Kategorie',
      fitment_make: 'Marke',
      fitment_model: 'Modell',
    })
  })

  it('does not auto-map an AW column to the time in hours', () => {
    const mapping = suggestColumnMapping(['AW'], 'LABOR_OPERATION', LABOR_OPERATION_IMPORT_FIELDS)

    expect(mapping.standard_aw).toBeUndefined()
  })

  it('auto-suggests supplier price list columns from German supplier CSV', () => {
    const headers = [
      'Lieferanten-Artikelnummer',
      'EAN',
      'Beschreibung',
      'Marke',
      'Einkaufspreis',
      'UVP',
      'Einheit',
    ]
    const mapping = suggestColumnMapping(headers, 'SUPPLIER_PRICE_LIST', SUPPLIER_PRICE_LIST_IMPORT_FIELDS)

    expect(mapping).toEqual({
      supplier_article_no: 'Lieferanten-Artikelnummer',
      ean: 'EAN',
      description: 'Beschreibung',
      brand: 'Marke',
      cost_price: 'Einkaufspreis',
      rrp: 'UVP',
      unit: 'Einheit',
    })
  })

  it('drops profile columns that are not in the current CSV headers', () => {
    const constrained = constrainMappingToCsvHeaders(
      { external_id: 'Missing-Col', last_name: 'Nachname' },
      ['Kunden-Nr', 'Nachname'],
    )
    expect(constrained).toEqual({ last_name: 'Nachname' })
  })

  it('flags missing required fields', () => {
    const missing = validateRequiredMappings({}, CUSTOMER_IMPORT_FIELDS)
    expect(missing).toEqual(['external_id'])

    const ok = validateRequiredMappings({ external_id: 'Kunden-Nr' }, CUSTOMER_IMPORT_FIELDS)
    expect(ok).toEqual([])

    const supplierMissing = validateRequiredMappings({}, SUPPLIER_PRICE_LIST_IMPORT_FIELDS)
    expect(supplierMissing).toEqual(['supplier_article_no', 'description', 'cost_price'])

    const supplierOk = validateRequiredMappings(
      {
        supplier_article_no: 'ArtNr',
        description: 'Bezeichnung',
        cost_price: 'EK',
      },
      SUPPLIER_PRICE_LIST_IMPORT_FIELDS,
    )
    expect(supplierOk).toEqual([])
  })
})

describe('AUT-3718: supplier template with the whole record', () => {
  const german = [
    'Lieferanten-Nr', 'Name', 'Kontonummer', 'E-Mail', 'Straße', 'PLZ', 'Ort', 'Land', 'Unterstützte Marken',
    'Telefon', 'Ansprechpartner', 'Ansprechpartner Funktion', 'Ansprechpartner Telefon', 'Ansprechpartner E-Mail',
    'UID', 'IBAN', 'BIC', 'Unsere Kundennummer', 'Zahlungsziel Tage', 'Skonto Tage', 'Skonto Prozent',
  ]
  const keys = VENDOR_IMPORT_FIELDS.map((field) => field.key)

  it('maps every column of the German and the canonical file', () => {
    for (const headers of [german, keys]) {
      const mapping = suggestColumnMapping(headers, 'VENDOR', VENDOR_IMPORT_FIELDS)
      expect(keys.map((key) => mapping[key])).toEqual(headers)
    }
  })

  it('requires only the name', () => {
    expect(validateRequiredMappings({ name: 'Name' }, VENDOR_IMPORT_FIELDS)).toEqual([])
    expect(validateRequiredMappings({}, VENDOR_IMPORT_FIELDS)).not.toEqual([])
  })
})

describe('AUT-3481: German template headers and old English ones', () => {
  const cases = [
    [
      'PART',
      PART_IMPORT_FIELDS,
      'Teile-Nr;Artikelnummer;Bezeichnung;Einheit;Einkaufspreis netto;Verkaufspreis netto;EAN;Marke;Erlösgruppe;Lieferanten-Nr;Lieferanten-Artikelnummer;Ersetzt durch;Altteilpfand (netto);Pfandteil',
      'external_id;sku;name;unit;cost_price;retail_price;ean;make;revenue_group_code;vendor_external_id;vendor_part_no;superseded_by_external_id;core_charge_net;is_core_part',
    ],
    [
      'VENDOR',
      VENDOR_IMPORT_FIELDS,
      'Lieferanten-Nr;Name;Kontonummer;E-Mail;Straße;PLZ;Ort;Land;Unterstützte Marken',
      'external_id;name;account_number;email;address_street;address_zip;address_city;address_country;supported_brands',
    ],
    [
      'TYRE_SET',
      TYRE_SET_IMPORT_FIELDS,
      'Reifensatz-Nr;Kunden-Nr;Fahrzeug-Nr;Standort-Code;Lagerplatz-Code;Lagerplatz-Bezeichnung;Bezeichnung;Saison;Anzahl;Felgentyp;Marke;Modell;Reifendimension;Profiltiefe VL;Profiltiefe VR;Profiltiefe HL;Profiltiefe HR;DOT VL;DOT VR;DOT HL;DOT HR;Zustandshinweise;Lagerstatus;Eingelagert seit;Letzte Änderung;Geplanter Wechsel',
      'external_id;customer_external_id;vehicle_external_id;site_code;bin_code;bin_label;label;season;tyre_count;rim_type;brand;model;dimension;positions_json;condition_notes;status;stored_since;last_change_on;planned_swap_on',
    ],
    [
      'PART_SITE_HISTORY',
      getImportFieldsForEntity('PART_SITE_HISTORY'),
      'Artikelnummer;Standort-Code;Letzter Abgang;Letzter Zugang;Erster Zugang',
      'part_number;site_code;last_issue_date;last_receipt_date;first_receipt_date',
    ],
    [
      'PART_SITE_MONTHLY_QUANTITY',
      getImportFieldsForEntity('PART_SITE_MONTHLY_QUANTITY'),
      'Artikelnummer;Standort-Code;Monat;Abgang',
      'part_number;site_code;month;quantity',
    ],
  ] as const

  it.each(cases)('maps every %s column of both header generations', (entity, fields, german, english) => {
    for (const line of [german, english]) {
      const headers = line.split(';')
      const mapping = suggestColumnMapping(headers, entity, fields)
      expect(Object.values(mapping)).toEqual(expect.arrayContaining(headers))
      expect(Object.values(mapping)).toHaveLength(headers.length)
      expect(validateRequiredMappings(mapping, fields)).toEqual([])
    }
  })
})

describe('AUT-3495: price headings without "netto" still map', () => {
  it('maps the former parts template headings', () => {
    expect(suggestColumnMapping(['Einkaufspreis', 'Verkaufspreis'], 'PART', PART_IMPORT_FIELDS)).toEqual({
      cost_price: 'Einkaufspreis',
      retail_price: 'Verkaufspreis',
    })
  })
})

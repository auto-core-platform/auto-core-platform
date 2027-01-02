import { ImportEntityType } from '@prisma/client';
import type { ImportTemplateDefinition } from './import.types.js';
import { serializeCsv } from './csv-parse.util.js';

export const CUSTOMER_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.CUSTOMER,
  fields: [
    { key: 'external_id', label_de: 'Kunden-Nr', required: true },
    { key: 'type', label_de: 'Typ', required: false },
    { key: 'company_name', label_de: 'Firmenname', required: false },
    { key: 'first_name', label_de: 'Vorname', required: false },
    { key: 'last_name', label_de: 'Nachname', required: false },
    { key: 'email', label_de: 'E-Mail', required: false },
    { key: 'phone', label_de: 'Telefon', required: false },
    { key: 'phone_mobile', label_de: 'Telefon mobil', required: false },
    { key: 'phone_home', label_de: 'Telefon privat', required: false },
    { key: 'phone_work', label_de: 'Telefon Arbeit', required: false },
    { key: 'phone_other', label_de: 'Telefon sonstige', required: false },
    { key: 'vat_id', label_de: 'UID', required: false },
    { key: 'address_street', label_de: 'Straße', required: false },
    { key: 'address_zip', label_de: 'PLZ', required: false },
    { key: 'address_city', label_de: 'Ort', required: false },
    { key: 'address_country', label_de: 'Land', required: false },
    { key: 'salutation', label_de: 'Anrede', required: false },
    { key: 'title', label_de: 'Titel', required: false },
    { key: 'title_suffix', label_de: 'Titel nachgestellt', required: false },
    { key: 'letter_salutation', label_de: 'Briefanrede', required: false },
    { key: 'block_level', label_de: 'Sperrstufe', required: false },
    { key: 'block_reason', label_de: 'Sperrgrund', required: false },
    {
      key: 'payment_terms_days',
      label_de: 'Zahlungsziel Tage',
      required: false,
    },
    {
      key: 'payment_terms_text',
      label_de: 'Zahlungsbedingung',
      required: false,
    },
    { key: 'payment_mode', label_de: 'Zahlung', required: false },
    { key: 'credit_limit', label_de: 'Kreditlimit', required: false },
  ],
  csv_header:
    'Kunden-Nr;Typ;Firmenname;Vorname;Nachname;E-Mail;Telefon;Telefon mobil;Telefon privat;Telefon Arbeit;Telefon sonstige;UID;Straße;PLZ;Ort;Land;Anrede;Titel;Titel nachgestellt;Briefanrede;Sperrstufe;Sperrgrund;Zahlungsziel Tage;Zahlungsbedingung;Zahlung;Kreditlimit',
  example_row:
    'K-1001;Privat;;Anna;Muster;anna.muster@example.com;01 2345678;;;;;;Musterstraße 1;1010;Wien;Österreich;;;;;;;;;;',
};

export const VEHICLE_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.VEHICLE,
  fields: [
    { key: 'external_id', label_de: 'Fahrzeug-Nr', required: true },
    { key: 'vin', label_de: 'FIN', required: false },
    { key: 'plate', label_de: 'Kennzeichen', required: false },
    { key: 'make', label_de: 'Marke', required: true },
    { key: 'model', label_de: 'Modell', required: true },
    { key: 'year', label_de: 'Baujahr', required: false },
    {
      key: 'first_registration_date',
      label_de: 'Erstzulassung',
      required: false,
    },
    { key: 'mileage', label_de: 'Kilometerstand', required: false },
    { key: 'color', label_de: 'Farbe', required: false },
    {
      key: 'owner_customer_external_id',
      label_de: 'Kunden-Nr',
      required: false,
    },
    { key: 'key_number', label_de: 'Schlüsselnummer', required: false },
  ],
  csv_header:
    'Fahrzeug-Nr;FIN;Kennzeichen;Marke;Modell;Baujahr;Erstzulassung;Kilometerstand;Farbe;Kunden-Nr;Schlüsselnummer',
  example_row:
    'F-2001;WVWZZZ1KZAW000001;W-123AB;VW;Golf;2020;10.04.2020;45.000;Blau;K-1001;S-12',
};

export const LABOR_OPERATION_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.LABOR_OPERATION,
  fields: [
    { key: 'external_id', label_de: 'Arbeitswert-Nr', required: true },
    { key: 'code', label_de: 'AW-Code', required: true },
    { key: 'description', label_de: 'Beschreibung', required: true },
    { key: 'standard_aw', label_de: 'Vorgabezeit (Std.)', required: true },
    { key: 'hourly_rate', label_de: 'Stundensatz', required: true },
    { key: 'internal_cost', label_de: 'Interner Kostensatz', required: false },
    { key: 'fixed_price_net', label_de: 'Festpreis netto', required: false },
    { key: 'category_name', label_de: 'Kategorie', required: false },
    { key: 'fitment_make', label_de: 'Marke', required: false },
    { key: 'fitment_model', label_de: 'Modell', required: false },
    { key: 'fitment_year_from', label_de: 'Baujahr von', required: false },
    { key: 'fitment_year_to', label_de: 'Baujahr bis', required: false },
    { key: 'fitment_engine_code', label_de: 'Motorcode', required: false },
  ],
  csv_header:
    'Arbeitswert-Nr;AW-Code;Beschreibung;Vorgabezeit (Std.);Stundensatz;Interner Kostensatz;Festpreis netto;Kategorie;Marke;Modell;Baujahr von;Baujahr bis;Motorcode',
  example_row:
    'AW-1;BR-VA;Bremsbeläge vorne erneuern;0,8;120,00;60,00;;Bremsen;VW;Golf;2015;2020;',
};

export const VEHICLE_PARTY_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.VEHICLE_PARTY,
  fields: [
    { key: 'external_id', label_de: 'Beteiligten-Nr', required: true },
    { key: 'vehicle_external_id', label_de: 'Fahrzeug-Nr', required: true },
    { key: 'customer_external_id', label_de: 'Kunden-Nr', required: true },
    { key: 'role', label_de: 'Rolle', required: true },
    { key: 'valid_from', label_de: 'Gültig ab', required: false },
    { key: 'valid_to', label_de: 'Gültig bis', required: false },
    { key: 'notes', label_de: 'Notizen', required: false },
  ],
  csv_header:
    'external_id;vehicle_external_id;customer_external_id;role;valid_from;valid_to;notes',
};

export const VEHICLE_DUE_DATE_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.VEHICLE_DUE_DATE,
  fields: [
    { key: 'external_id', label_de: 'Fälligkeits-Nr', required: true },
    { key: 'vehicle_external_id', label_de: 'Fahrzeug-Nr', required: true },
    { key: 'kind', label_de: 'Art', required: true },
    { key: 'inspected_on', label_de: 'Begutachtet am', required: false },
    {
      key: 'plaketten_valid_until_year',
      label_de: 'Plakette gültig bis (Jahr)',
      required: false,
    },
    {
      key: 'plaketten_valid_until_month',
      label_de: 'Plakette gültig bis (Monat)',
      required: false,
    },
    { key: 'due_date', label_de: 'Fällig am', required: false },
    { key: 'due_mileage', label_de: 'Fällig bei km', required: false },
    { key: 'external_ref', label_de: 'Referenz', required: false },
    { key: 'station_name', label_de: 'Prüfstelle', required: false },
    { key: 'notes', label_de: 'Notizen', required: false },
  ],
  csv_header:
    'external_id;vehicle_external_id;kind;inspected_on;plaketten_valid_until_year;plaketten_valid_until_month;due_date;due_mileage;external_ref;station_name;notes',
};

export const VEHICLE_NOTICE_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.VEHICLE_NOTICE,
  fields: [
    { key: 'external_id', label_de: 'Hinweis-Nr', required: true },
    { key: 'vehicle_external_id', label_de: 'Fahrzeug-Nr', required: true },
    { key: 'type', label_de: 'Art', required: true },
    { key: 'title', label_de: 'Titel', required: true },
    { key: 'body', label_de: 'Text', required: false },
    { key: 'status', label_de: 'Status', required: true },
    { key: 'due_date', label_de: 'Fällig am', required: false },
    { key: 'due_mileage', label_de: 'Fällig bei km', required: false },
    { key: 'external_ref', label_de: 'Aktionscode', required: false },
    { key: 'created_at', label_de: 'Erstellt am', required: false },
    { key: 'resolved_at', label_de: 'Erledigt am', required: false },
  ],
  csv_header:
    'external_id;vehicle_external_id;type;title;body;status;due_date;due_mileage;external_ref;created_at;resolved_at',
};

export const SUPPLIER_PRICE_LIST_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.SUPPLIER_PRICE_LIST,
  fields: [
    {
      key: 'supplier_article_no',
      label_de: 'Lieferanten-Artikelnummer',
      required: true,
    },
    { key: 'ean', label_de: 'EAN', required: false },
    { key: 'description', label_de: 'Beschreibung', required: true },
    { key: 'brand', label_de: 'Marke', required: false },
    { key: 'cost_price', label_de: 'Einkaufspreis netto', required: true },
    { key: 'price_per', label_de: 'Preis je', required: false },
    { key: 'rrp', label_de: 'UVP', required: false },
    { key: 'unit', label_de: 'Einheit', required: false },
  ],
  csv_header:
    'Lieferanten-Artikelnummer;EAN;Beschreibung;Marke;Einkaufspreis netto;Preis je;UVP;Einheit',
  example_row: 'BR-4711;;Bremsbelagsatz vorne;Bosch;12,50;1;29,90;Stk',
};

export const TYRE_SET_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.TYRE_SET,
  fields: [
    { key: 'external_id', label_de: 'Reifensatz-Nr', required: true },
    { key: 'customer_external_id', label_de: 'Kunden-Nr', required: true },
    { key: 'vehicle_external_id', label_de: 'Fahrzeug-Nr', required: false },
    { key: 'site_code', label_de: 'Standort-Code', required: true },
    { key: 'bin_code', label_de: 'Lagerplatz-Code', required: false },
    { key: 'bin_label', label_de: 'Lagerplatz-Bezeichnung', required: false },
    { key: 'label', label_de: 'Bezeichnung', required: true },
    { key: 'season', label_de: 'Saison', required: true },
    { key: 'tyre_count', label_de: 'Anzahl', required: true },
    { key: 'rim_type', label_de: 'Felgentyp', required: true },
    { key: 'brand', label_de: 'Marke', required: false },
    { key: 'model', label_de: 'Modell', required: false },
    { key: 'dimension', label_de: 'Dimension', required: false },
    { key: 'tread_depth_fl', label_de: 'Profiltiefe VL', required: false },
    { key: 'tread_depth_fr', label_de: 'Profiltiefe VR', required: false },
    { key: 'tread_depth_rl', label_de: 'Profiltiefe HL', required: false },
    { key: 'tread_depth_rr', label_de: 'Profiltiefe HR', required: false },
    { key: 'dot_code_fl', label_de: 'DOT VL', required: false },
    { key: 'dot_code_fr', label_de: 'DOT VR', required: false },
    { key: 'dot_code_rl', label_de: 'DOT HL', required: false },
    { key: 'dot_code_rr', label_de: 'DOT HR', required: false },
    { key: 'condition_notes', label_de: 'Zustandshinweise', required: false },
    { key: 'status', label_de: 'Status', required: true },
    { key: 'stored_since', label_de: 'Eingelagert seit', required: false },
    { key: 'last_change_on', label_de: 'Letzte Änderung', required: false },
    { key: 'planned_swap_on', label_de: 'Geplanter Wechsel', required: false },
  ],
  csv_header:
    'Reifensatz-Nr;Kunden-Nr;Fahrzeug-Nr;Standort-Code;Lagerplatz-Code;Lagerplatz-Bezeichnung;Bezeichnung;Saison;Anzahl;Felgentyp;Marke;Modell;Reifendimension;Profiltiefe VL;Profiltiefe VR;Profiltiefe HL;Profiltiefe HR;DOT VL;DOT VR;DOT HL;DOT HR;Zustandshinweise;Lagerstatus;Eingelagert seit;Letzte Änderung;Geplanter Wechsel',
  example_row:
    'R-3001;K-1001;F-2001;MAIN;;A-01;Winterräder Golf;Winter;4;Alu;Michelin;Alpin 6;205/55 R16;6,5;6,5;6,0;6,0;1024;1024;1024;1024;Sensoren geprüft;Eingelagert;10.04.2026;10.04.2026;15.10.2026',
};

export const LEGACY_OPEN_ITEM_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.LEGACY_OPEN_ITEM,
  fields: [
    { key: 'external_id', label_de: 'Posten-Nr', required: true },
    { key: 'document_external_id', label_de: 'Beleg-Nr', required: false },
    { key: 'customer_external_id', label_de: 'Kunden-Nr', required: true },
    { key: 'legal_entity_code', label_de: 'Gesellschaft', required: true },
    { key: 'site_code', label_de: 'Standort-Code', required: false },
    { key: 'doc_type', label_de: 'Belegart', required: true },
    { key: 'doc_no', label_de: 'Belegnummer', required: true },
    { key: 'doc_date', label_de: 'Belegdatum', required: true },
    { key: 'due_date', label_de: 'Fälligkeit', required: false },
    { key: 'currency', label_de: 'Währung', required: true },
    { key: 'original_amount', label_de: 'Ursprungsbetrag', required: true },
    { key: 'remaining_amount', label_de: 'Restbetrag', required: true },
    { key: 'balance_as_of', label_de: 'Stichtag', required: true },
    { key: 'instalments', label_de: 'Raten (JSON)', required: false },
    { key: 'legal_hold', label_de: 'Aufbewahrungssperre', required: false },
  ],
  csv_header:
    'Posten-Nr;Beleg-Nr;Kunden-Nr;Gesellschaft;Standort-Code;Belegart;Belegnummer;Belegdatum;Fälligkeit;Währung;Ursprungsbetrag;Restbetrag;Stichtag;Raten (JSON);Aufbewahrungssperre',
  example_row:
    'OP-1;;K-1001;Muster GmbH;;Rechnung;RE-815;15.03.2026;14.04.2026;EUR;1.234,56;1.000,00;30.06.2026;;\nOP-2;;K-1001;Muster GmbH;;Mahngebühr;MG-42;20.05.2026;;EUR;12,50;12,50;30.06.2026;;',
};

export const STOCK_OPENING_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.STOCK_OPENING_BALANCE,
  fields: [
    { key: 'external_id', label_de: 'Bestandszeile-Nr', required: true },
    { key: 'part_external_id', label_de: 'Teile-Nr', required: true },
    { key: 'site_code', label_de: 'Standort-Code', required: true },
    { key: 'bin_code', label_de: 'Lagerplatz-Code', required: true },
    { key: 'quantity', label_de: 'Menge', required: true },
    { key: 'unit_cost', label_de: 'Einstandspreis', required: true },
  ],
  csv_header:
    'external_id;part_external_id;site_code;bin_code;quantity;unit_cost',
};

export const VEHICLE_STOCK_OPENING_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.VEHICLE_STOCK_OPENING,
  fields: [
    { key: 'external_id', label_de: 'Bestandszeile-Nr', required: true },
    { key: 'vehicle_external_id', label_de: 'Fahrzeug-Nr', required: true },
    { key: 'site_code', label_de: 'Standort-Code', required: true },
    { key: 'location_code', label_de: 'Stellplatz-Code', required: false },
    { key: 'inventory_role', label_de: 'Fahrzeugart', required: true },
    { key: 'tax_basis', label_de: 'Steuerart', required: true },
    { key: 'received_on', label_de: 'Eingangsdatum', required: true },
    { key: 'purchase_price', label_de: 'Einkaufspreis', required: true },
    {
      key: 'seller_vendor_external_id',
      label_de: 'Lieferanten-Nr',
      required: false,
    },
    {
      key: 'seller_customer_external_id',
      label_de: 'Kunden-Nr',
      required: false,
    },
    {
      key: 'seller_invoice_number',
      label_de: 'Rechnungsnummer Verkäufer',
      required: false,
    },
  ],
  csv_header:
    'external_id;vehicle_external_id;site_code;location_code;inventory_role;tax_basis;received_on;purchase_price;seller_vendor_external_id;seller_customer_external_id;seller_invoice_number',
};

export const VEHICLE_STOCK_OPENING_COST_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.VEHICLE_STOCK_OPENING_COST,
  fields: [
    { key: 'external_id', label_de: 'Kostenzeile-Nr', required: true },
    {
      key: 'opening_external_id',
      label_de: 'Bestandszeile-Nr',
      required: true,
    },
    { key: 'posting_date', label_de: 'Buchungsdatum', required: true },
    { key: 'amount', label_de: 'Betrag netto', required: true },
    { key: 'cost_category', label_de: 'Kostenart', required: true },
    { key: 'notes', label_de: 'Notiz', required: false },
  ],
  csv_header:
    'external_id;opening_external_id;posting_date;amount;cost_category;notes',
};

export const LABOR_PRICE_GROUP_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.LABOR_PRICE_GROUP,
  fields: [
    { key: 'external_id', label_de: 'Preisgruppen-Nr', required: true },
    { key: 'code', label_de: 'Code', required: true },
    { key: 'name', label_de: 'Name', required: true },
    { key: 'hourly_rate', label_de: 'Stundensatz', required: true },
    { key: 'is_active', label_de: 'Aktiv', required: false },
  ],
  csv_header: 'external_id;code;name;hourly_rate;is_active',
};

/** Package versions (labor_packages.csv); the items file adds package_version_external_id and line_no. */
export const LABOR_PACKAGE_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.LABOR_PACKAGE,
  fields: [
    { key: 'external_id', label_de: 'Paketversions-Nr', required: true },
    { key: 'code', label_de: 'Code', required: true },
    { key: 'name', label_de: 'Name', required: true },
    { key: 'make', label_de: 'Marke', required: false },
    { key: 'description', label_de: 'Beschreibung', required: false },
    { key: 'is_active', label_de: 'Aktiv', required: false },
    { key: 'version', label_de: 'Version', required: true },
    { key: 'valid_from', label_de: 'Gültig ab', required: true },
    { key: 'valid_to', label_de: 'Gültig bis', required: false },
    { key: 'fixed_price_net', label_de: 'Festpreis netto', required: false },
    { key: 'fitment_model', label_de: 'Modell', required: false },
    { key: 'fitment_year_from', label_de: 'Baujahr von', required: false },
    { key: 'fitment_year_to', label_de: 'Baujahr bis', required: false },
  ],
  csv_header:
    'external_id;code;name;make;description;is_active;version;valid_from;valid_to;fixed_price_net;fitment_model;fitment_year_from;fitment_year_to',
};

const LEGACY_DOCUMENT_FIELDS: ImportTemplateDefinition['fields'] = [
  { key: 'external_id', label_de: 'external_id', required: true },
  { key: 'doc_type', label_de: 'doc_type', required: false },
  { key: 'origin', label_de: 'origin', required: false },
  { key: 'doc_no', label_de: 'doc_no', required: false },
  { key: 'doc_date', label_de: 'doc_date', required: false },
  { key: 'due_date', label_de: 'due_date', required: false },
  { key: 'order_no', label_de: 'order_no', required: false },
  { key: 'legal_entity_code', label_de: 'legal_entity_code', required: false },
  { key: 'site_code', label_de: 'site_code', required: false },
  {
    key: 'customer_external_id',
    label_de: 'customer_external_id',
    required: false,
  },
  {
    key: 'bill_to_customer_external_id',
    label_de: 'bill_to_customer_external_id',
    required: false,
  },
  {
    key: 'vehicle_external_id',
    label_de: 'vehicle_external_id',
    required: false,
  },
  { key: 'vin_snapshot', label_de: 'vin_snapshot', required: false },
  { key: 'mileage', label_de: 'mileage', required: false },
  { key: 'currency', label_de: 'currency', required: false },
  { key: 'net_total', label_de: 'net_total', required: false },
  { key: 'vat_total', label_de: 'vat_total', required: false },
  { key: 'gross_total', label_de: 'gross_total', required: false },
  { key: 'vat_breakdown', label_de: 'vat_breakdown', required: false },
  { key: 'detail_level', label_de: 'detail_level', required: false },
  { key: 'summary_text', label_de: 'summary_text', required: false },
  { key: 'pdf_asset_name', label_de: 'pdf_asset_name', required: false },
  { key: 'legal_hold', label_de: 'legal_hold', required: false },
  { key: 'corrected_doc_no', label_de: 'corrected_doc_no', required: false },
];

const LEGACY_DOCUMENT_CSV_HEADER =
  'external_id;doc_type;origin;doc_no;doc_date;due_date;order_no;legal_entity_code;site_code;customer_external_id;bill_to_customer_external_id;vehicle_external_id;vin_snapshot;mileage;currency;net_total;vat_total;gross_total;vat_breakdown;detail_level;summary_text;pdf_asset_name;legal_hold;corrected_doc_no';

export const LEGACY_INVOICE_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.LEGACY_INVOICE,
  fields: LEGACY_DOCUMENT_FIELDS,
  csv_header: LEGACY_DOCUMENT_CSV_HEADER,
};

export const LEGACY_SERVICE_ORDER_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.LEGACY_SERVICE_ORDER,
  fields: LEGACY_DOCUMENT_FIELDS,
  csv_header: LEGACY_DOCUMENT_CSV_HEADER,
};

export const LABOR_STANDARD_TIME_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.LABOR_STANDARD_TIME,
  fields: [
    { key: 'external_id', label_de: 'Zeit-Nr', required: true },
    { key: 'make', label_de: 'Marke', required: true },
    { key: 'code', label_de: 'Code', required: true },
    { key: 'model', label_de: 'Modell', required: true },
    { key: 'year_from', label_de: 'Baujahr von', required: false },
    { key: 'year_to', label_de: 'Baujahr bis', required: false },
    { key: 'engine_code', label_de: 'Motorcode', required: false },
    { key: 'standard_aw', label_de: 'Vorgabezeit (Std.)', required: true },
  ],
  csv_header:
    'external_id;make;code;model;year_from;year_to;engine_code;standard_aw',
};

export const VENDOR_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.VENDOR,
  fields: [
    { key: 'external_id', label_de: 'Lieferanten-Nr', required: false },
    { key: 'name', label_de: 'Name', required: true },
    { key: 'account_number', label_de: 'Kontonummer', required: false },
    { key: 'email', label_de: 'E-Mail', required: false },
    { key: 'address_street', label_de: 'Straße', required: false },
    { key: 'address_zip', label_de: 'PLZ', required: false },
    { key: 'address_city', label_de: 'Ort', required: false },
    { key: 'address_country', label_de: 'Land', required: false },
    {
      key: 'supported_brands',
      label_de: 'Unterstützte Marken',
      required: false,
    },
    { key: 'phone', label_de: 'Telefon', required: false },
    { key: 'contact_name', label_de: 'Ansprechpartner', required: false },
    {
      key: 'contact_role',
      label_de: 'Ansprechpartner Funktion',
      required: false,
    },
    {
      key: 'contact_phone',
      label_de: 'Ansprechpartner Telefon',
      required: false,
    },
    {
      key: 'contact_email',
      label_de: 'Ansprechpartner E-Mail',
      required: false,
    },
    { key: 'vat_id', label_de: 'UID', required: false },
    { key: 'iban', label_de: 'IBAN', required: false },
    { key: 'bic', label_de: 'BIC', required: false },
    {
      key: 'own_customer_number',
      label_de: 'Unsere Kundennummer',
      required: false,
    },
    {
      key: 'payment_term_days',
      label_de: 'Zahlungsziel Tage',
      required: false,
    },
    { key: 'skonto_days', label_de: 'Skonto Tage', required: false },
    { key: 'skonto_percent', label_de: 'Skonto Prozent', required: false },
  ],
  csv_header:
    'Lieferanten-Nr;Name;Kontonummer;E-Mail;Straße;PLZ;Ort;Land;Unterstützte Marken;Telefon;Ansprechpartner;Ansprechpartner Funktion;Ansprechpartner Telefon;Ansprechpartner E-Mail;UID;IBAN;BIC;Unsere Kundennummer;Zahlungsziel Tage;Skonto Tage;Skonto Prozent',
  example_row:
    'L-100;Muster Teilehandel GmbH;70001;office@example.com;Industriestraße 5;4020;Linz;Österreich;VW, Audi;0732 123456;Maria Muster;Verkauf;0732 123457;maria.muster@example.com;ATU12345678;AT61 1904 3002 3457 3201;BKAUATWW;4711;30;14;2,5',
};

export const PART_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.PART,
  fields: [
    { key: 'external_id', label_de: 'Teile-Nr', required: true },
    { key: 'sku', label_de: 'Artikelnummer', required: true },
    { key: 'name', label_de: 'Bezeichnung', required: true },
    { key: 'unit', label_de: 'Einheit', required: true },
    { key: 'cost_price', label_de: 'Einkaufspreis netto', required: false },
    { key: 'retail_price', label_de: 'Verkaufspreis netto', required: true },
    { key: 'ean', label_de: 'EAN', required: false },
    { key: 'make', label_de: 'Marke', required: false },
    {
      key: 'revenue_group_code',
      label_de: 'Erlösgruppe',
      required: false,
    },
    {
      key: 'vendor_external_id',
      label_de: 'Lieferanten-Nr',
      required: false,
    },
    {
      key: 'vendor_part_no',
      label_de: 'Lieferanten-Artikelnummer',
      required: false,
    },
    {
      key: 'superseded_by_external_id',
      label_de: 'Ersetzt durch (Teile-Nr)',
      required: false,
    },
    {
      key: 'core_charge_net',
      label_de: 'Altteilpfand (netto)',
      required: false,
    },
    { key: 'is_core_part', label_de: 'Pfandteil', required: false },
  ],
  csv_header:
    'Teile-Nr;Artikelnummer;Bezeichnung;Einheit;Einkaufspreis netto;Verkaufspreis netto;EAN;Marke;Erlösgruppe;Lieferanten-Nr;Lieferanten-Artikelnummer;Ersetzt durch;Altteilpfand (netto);Pfandteil',
  example_row: 'T-100;MU-100;Ölfilter;Stk;6,50;12,90;;;;;;;;Nein',
};

/** Settings of a part at one site. The second example line shows the word that removes a value. */
export const PART_SITE_SETTING_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.PART_SITE_SETTING,
  fields: [
    { key: 'part_number', label_de: 'Artikelnummer', required: true },
    { key: 'site_code', label_de: 'Standort-Code', required: true },
    { key: 'min_stock', label_de: 'Mindestbestand', required: false },
    { key: 'refill_to', label_de: 'Auffüllen auf', required: false },
  ],
  csv_header: 'Artikelnummer;Standort-Code;Mindestbestand;Auffüllen auf',
  example_row: 'MU-100;MAIN;4;10\nMU-101;MAIN;löschen;',
};

/** Last movements of a part at one site from before ACP. */
export const PART_SITE_HISTORY_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.PART_SITE_HISTORY,
  fields: [
    { key: 'part_number', label_de: 'Artikelnummer', required: true },
    { key: 'site_code', label_de: 'Standort-Code', required: true },
    { key: 'last_issue_date', label_de: 'Letzter Abgang', required: false },
    { key: 'last_receipt_date', label_de: 'Letzter Zugang', required: false },
    { key: 'first_receipt_date', label_de: 'Erster Zugang', required: false },
  ],
  csv_header:
    'Artikelnummer;Standort-Code;Letzter Abgang;Letzter Zugang;Erster Zugang',
  example_row: 'MU-100;MAIN;14.03.2021;02.11.2020;05.06.2018',
};

/** Quantity sold or used per month before ACP. The second example line shows the word that removes a month. */
export const PART_SITE_MONTHLY_QUANTITY_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.PART_SITE_MONTHLY_QUANTITY,
  fields: [
    { key: 'part_number', label_de: 'Artikelnummer', required: true },
    { key: 'site_code', label_de: 'Standort-Code', required: true },
    { key: 'month', label_de: 'Monat', required: true },
    { key: 'quantity', label_de: 'Abgang', required: true },
  ],
  csv_header: 'Artikelnummer;Standort-Code;Monat;Abgang',
  example_row: 'MU-100;MAIN;11/2026;12\nMU-101;MAIN;11/2026;löschen',
};

export function buildTemplateCsv(template: ImportTemplateDefinition): string {
  const headers = template.csv_header.split(';');
  const rows = template.example_row
    ? template.example_row.split('\n').map((line) => line.split(';'))
    : [];
  return serializeCsv(headers, rows, ';');
}

/** The order file. Tasks and lines use the same import type with their own columns. */
export const OPEN_WORKSHOP_ORDER_TEMPLATE: ImportTemplateDefinition = {
  entity_type: ImportEntityType.OPEN_WORKSHOP_ORDER,
  fields: [
    { key: 'external_id', label_de: 'Auftrags-Nr', required: true },
    { key: 'original_order_no', label_de: 'Alte Auftragsnr.', required: true },
    { key: 'original_order_date', label_de: 'Auftragsdatum', required: true },
    { key: 'kind', label_de: 'Art', required: true },
    { key: 'source_status', label_de: 'Status im Vorsystem', required: true },
    {
      key: 'partially_invoiced',
      label_de: 'Teilweise verrechnet',
      required: true,
    },
    { key: 'site_code', label_de: 'Standort', required: true },
    { key: 'customer_external_id', label_de: 'Kunden-Nr', required: true },
    {
      key: 'bill_to_external_id',
      label_de: 'Rechnungsempfänger-Nr',
      required: false,
    },
    { key: 'vehicle_external_id', label_de: 'Fahrzeug-Nr', required: true },
    { key: 'vin_snapshot', label_de: 'FIN', required: false },
    { key: 'odometer', label_de: 'Kilometerstand', required: false },
    { key: 'fuel_level', label_de: 'Tankfüllung in %', required: false },
    { key: 'reported_issue', label_de: 'Kundenangabe', required: false },
    { key: 'planned_start_at', label_de: 'Geplanter Beginn', required: false },
    { key: 'planned_end_at', label_de: 'Geplantes Ende', required: false },
    { key: 'currency', label_de: 'Währung', required: true },
    { key: 'expected_net_total', label_de: 'Netto gesamt', required: true },
    {
      key: 'order_discount_net',
      label_de: 'Auftragsrabatt netto',
      required: true,
    },
    { key: 'purchase_order_no', label_de: 'Bestellnummer', required: false },
    { key: 'cost_centre', label_de: 'Kostenstelle', required: false },
    { key: 'driver_reference', label_de: 'Fahrerreferenz', required: false },
  ],
  csv_header:
    'external_id;original_order_no;original_order_date;kind;source_status;partially_invoiced;site_code;customer_external_id;bill_to_external_id;vehicle_external_id;vin_snapshot;odometer;fuel_level;reported_issue;planned_start_at;planned_end_at;currency;expected_net_total;order_discount_net;purchase_order_no;cost_centre;driver_reference',
};

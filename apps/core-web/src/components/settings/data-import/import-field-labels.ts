import deEnums from '../../../../../../locales/de/enums.json'
import enEnums from '../../../../../../locales/en/enums.json'
import { formatImportFieldLabel } from '@/lib/i18n/enum-labels'
import { importFieldSegmentForEntity, type ImportEntityTypeUi } from '@/lib/i18n/enum-registry'

export type { ImportEntityTypeUi }

export type ImportFieldDefinition = {
  key: string
  required: boolean
  headerAliases?: string[]
}

export const CUSTOMER_IMPORT_FIELDS: ImportFieldDefinition[] = [
  {
    key: 'external_id',
    required: true,
    headerAliases: [
      'kunden-nr',
      'kundennr',
      'customer no',
      'customer number',
      'customer_id',
      'external id',
      'external_id',
      'kdnr',
      'kd-nr',
    ],
  },
  {
    key: 'type',
    required: false,
    headerAliases: ['typ', 'type', 'customer type', 'kundentyp', 'art', 'kundenart'],
  },
  {
    key: 'company_name',
    required: false,
    headerAliases: ['firmenname', 'company', 'company name', 'firma'],
  },
  {
    key: 'first_name',
    required: false,
    headerAliases: ['vorname', 'first name', 'firstname', 'given name'],
  },
  {
    key: 'last_name',
    required: false,
    headerAliases: ['nachname', 'last name', 'lastname', 'surname', 'family name', 'zuname', 'familienname'],
  },
  {
    key: 'email',
    required: false,
    headerAliases: ['e-mail', 'email', 'mail', 'mailadresse'],
  },
  {
    key: 'phone',
    required: false,
    headerAliases: ['telefon', 'phone', 'tel', 'mobile', 'handy'],
  },
  {
    key: 'phone_mobile',
    required: false,
    headerAliases: ['telefon mobil', 'mobiltelefon', 'mobile phone', 'phone mobile', 'phone_mobile'],
  },
  {
    key: 'phone_home',
    required: false,
    headerAliases: ['telefon privat', 'private phone', 'home phone', 'phone home', 'phone_home'],
  },
  {
    key: 'phone_work',
    required: false,
    headerAliases: ['telefon arbeit', 'telefon geschäftlich', 'work phone', 'phone work', 'phone_work'],
  },
  {
    key: 'phone_other',
    required: false,
    headerAliases: ['telefon sonstige', 'other phone', 'phone other', 'phone_other'],
  },
  {
    key: 'vat_id',
    required: false,
    headerAliases: ['uid', 'vat', 'vat id', 'vat_id', 'ust-id', 'ust id', 'tax id'],
  },
  {
    key: 'address_street',
    required: false,
    headerAliases: ['straße', 'address_street', 'strasse', 'street', 'address', 'adresse'],
  },
  {
    key: 'address_zip',
    required: false,
    headerAliases: ['plz', 'address_zip', 'zip', 'postal code', 'postcode'],
  },
  {
    key: 'address_city',
    required: false,
    headerAliases: ['ort', 'address_city', 'city', 'town'],
  },
  {
    key: 'address_country',
    required: false,
    headerAliases: ['land', 'address_country', 'country', 'country code'],
  },
  { key: 'salutation', required: false, headerAliases: ['anrede', 'salutation'] },
  { key: 'title', required: false, headerAliases: ['titel', 'title'] },
  { key: 'title_suffix', required: false, headerAliases: ['titel nachgestellt', 'title suffix', 'title_suffix'] },
  { key: 'letter_salutation', required: false, headerAliases: ['briefanrede', 'letter_salutation', 'letter salutation'] },
  { key: 'block_level', required: false, headerAliases: ['sperrstufe', 'block level', 'block_level'] },
  { key: 'block_reason', required: false, headerAliases: ['sperrgrund', 'block reason', 'block_reason'] },
  {
    key: 'payment_terms_days',
    required: false,
    headerAliases: ['zahlungsziel tage', 'payment_terms_days', 'payment terms days'],
  },
  {
    key: 'payment_terms_text',
    required: false,
    headerAliases: ['zahlungsbedingung', 'payment terms', 'payment_terms_text'],
  },
  { key: 'payment_mode', required: false, headerAliases: ['zahlung', 'payment', 'payment_mode'] },
  { key: 'credit_limit', required: false, headerAliases: ['kreditlimit', 'credit limit', 'credit_limit'] },
]

export const VEHICLE_IMPORT_FIELDS: ImportFieldDefinition[] = [
  {
    key: 'external_id',
    required: true,
    headerAliases: [
      'fahrzeug-nr',
      'fahrzeugnr',
      'vehicle no',
      'vehicle number',
      'vehicle_id',
      'external id',
      'external_id',
    ],
  },
  {
    key: 'vin',
    required: false,
    headerAliases: ['fin', 'vin', 'fahrgestellnummer'],
  },
  {
    key: 'plate',
    required: false,
    headerAliases: ['kennzeichen', 'plate', 'license plate', 'registration'],
  },
  {
    key: 'make',
    required: true,
    headerAliases: ['marke', 'make', 'manufacturer', 'hersteller'],
  },
  {
    key: 'model',
    required: true,
    headerAliases: ['modell', 'model'],
  },
  {
    key: 'year',
    required: false,
    headerAliases: ['baujahr', 'year', 'model year', 'bj'],
  },
  {
    key: 'first_registration_date',
    required: false,
    headerAliases: [
      'erstzulassung',
      'first registration',
      'first registration date',
      'first_registration_date',
      'ez',
    ],
  },
  {
    key: 'mileage',
    required: false,
    headerAliases: ['kilometerstand', 'mileage', 'km', 'odometer'],
  },
  {
    key: 'color',
    required: false,
    headerAliases: ['farbe', 'color', 'colour'],
  },
  {
    key: 'owner_customer_external_id',
    required: false,
    headerAliases: [
      'kunden-nr',
      'customer no',
      'owner',
      'owner id',
      'owner_customer',
      'kundennr',
      'kdnr',
    ],
  },
  {
    key: 'key_number',
    required: false,
    headerAliases: ['schlüsselnummer', 'schluesselnummer', 'key number', 'key no'],
  },
]

export const LABOR_OPERATION_IMPORT_FIELDS: ImportFieldDefinition[] = [
  {
    key: 'external_id',
    required: true,
    headerAliases: [
      'arbeitswert-nr',
      'arbeitswertnr',
      'labor operation no',
      'labor operation number',
      'external id',
      'external_id',
    ],
  },
  {
    key: 'code',
    required: true,
    headerAliases: ['aw-code', 'aw code', 'code', 'arbeitswert', 'labor code'],
  },
  {
    key: 'description',
    required: true,
    headerAliases: ['beschreibung', 'description', 'bezeichnung'],
  },
  {
    key: 'standard_aw',
    required: true,
    // No "AW" aliases: the file holds decimal hours, an AW column must be mapped by hand.
    headerAliases: ['standard_aw', 'vorgabezeit', 'stunden', 'hours'],
  },
  {
    key: 'hourly_rate',
    required: true,
    headerAliases: [
      'stundensatz',
      'hourly rate',
      'hourly_rate',
      'verrechnungssatz',
      'vk stundensatz',
    ],
  },
  {
    key: 'internal_cost',
    required: false,
    headerAliases: [
      'interner kostensatz',
      'internal cost',
      'internal_cost',
      'ek stundensatz',
    ],
  },
  {
    key: 'fixed_price_net',
    required: false,
    headerAliases: ['festpreis netto', 'festpreis', 'fixed price', 'fixed_price_net'],
  },
  {
    key: 'category_name',
    required: false,
    headerAliases: ['kategorie', 'category', 'category name', 'category_name'],
  },
  {
    key: 'fitment_make',
    required: false,
    headerAliases: ['marke', 'make', 'fitment make', 'fitment_make'],
  },
  {
    key: 'fitment_model',
    required: false,
    headerAliases: ['modell', 'model', 'fitment model', 'fitment_model'],
  },
  {
    key: 'fitment_year_from',
    required: false,
    headerAliases: [
      'baujahr von',
      'year from',
      'fitment year from',
      'fitment_year_from',
    ],
  },
  {
    key: 'fitment_year_to',
    required: false,
    headerAliases: [
      'baujahr bis',
      'year to',
      'fitment year to',
      'fitment_year_to',
    ],
  },
  {
    key: 'fitment_engine_code',
    required: false,
    headerAliases: [
      'motorcode',
      'engine code',
      'fitment engine code',
      'fitment_engine_code',
    ],
  },
]

export const SUPPLIER_PRICE_LIST_IMPORT_FIELDS: ImportFieldDefinition[] = [
  {
    key: 'supplier_article_no',
    required: true,
    headerAliases: [
      'lieferanten-artikelnummer',
      'lieferanten-artikelnr',
      'lieferantenartikelnr',
      'lieferantenartikelnummer',
      'artikelnummer',
      'artikelnr',
      'art-nr',
      'art.-nr.',
      'artikelnr.',
      'supplier article no',
      'supplier article no.',
      'supplier article number',
      'supplier_article_no',
      'part no',
      'part number',
      'item no',
      'item_no',
    ],
  },
  {
    key: 'ean',
    required: false,
    headerAliases: ['ean', 'barcode', 'gtin', 'ean-code', 'ean code'],
  },
  {
    key: 'description',
    required: true,
    headerAliases: [
      'artikelbezeichnung',
      'bezeichnung',
      'beschreibung',
      'description',
      'name',
      'artikelname',
      'part description',
    ],
  },
  {
    key: 'brand',
    required: false,
    headerAliases: ['markenname', 'marke', 'brand', 'hersteller', 'manufacturer'],
  },
  {
    key: 'cost_price',
    required: true,
    headerAliases: [
      'einkaufspreis (netto)',
      'einkaufspreis netto',
      'einkaufspreis',
      'ek',
      'ek netto',
      'ek-preis',
      'ek preis',
      'cost',
      'cost price',
      'cost_price',
      'purchase price',
      'net cost',
    ],
  },
  {
    key: 'price_per',
    required: false,
    headerAliases: ['preis je', 'preis pro', 'preiseinheit', 'price per', 'price unit', 'price_per'],
  },
  {
    key: 'rrp',
    required: false,
    headerAliases: [
      'uvp / rrp (brutto/netto)',
      'uvp',
      'rrp',
      'uvp brutto',
      'uvp netto',
      'uvp-preis',
      'recommended retail price',
      'list price',
      'listenpreis',
    ],
  },
  {
    key: 'unit',
    required: false,
    headerAliases: ['einheit', 'unit', 'vpe', 'uom', 'mengeneinheit'],
  },
]

export const TYRE_SET_IMPORT_FIELDS: ImportFieldDefinition[] = [
  { key: 'external_id', required: true, headerAliases: ['external_id', 'reifensatz-nr', 'tyre set id'] },
  { key: 'customer_external_id', required: true, headerAliases: ['customer_external_id', 'kunden-nr', 'customer id', 'kdnr', 'kundennr'] },
  { key: 'vehicle_external_id', required: false, headerAliases: ['vehicle_external_id', 'fahrzeug-nr', 'vehicle id'] },
  { key: 'site_code', required: true, headerAliases: ['site_code', 'standort-code', 'site code'] },
  { key: 'bin_code', required: false, headerAliases: ['bin_code', 'lagerplatz-code', 'bin code'] },
  { key: 'bin_label', required: false, headerAliases: ['bin_label', 'lagerplatz-bezeichnung', 'bin label'] },
  { key: 'label', required: true, headerAliases: ['label', 'bezeichnung'] },
  { key: 'season', required: true, headerAliases: ['season', 'saison'] },
  { key: 'tyre_count', required: true, headerAliases: ['tyre_count', 'anzahl', 'tyre count'] },
  { key: 'rim_type', required: true, headerAliases: ['rim_type', 'felgentyp', 'rim type'] },
  { key: 'brand', required: false, headerAliases: ['brand', 'marke'] },
  { key: 'model', required: false, headerAliases: ['model', 'modell'] },
  { key: 'dimension', required: false, headerAliases: ['dimension'] },
  { key: 'positions_json', required: false, headerAliases: ['positions_json', 'positionen (json)'] },
  { key: 'tread_depth_fl', required: false, headerAliases: ['tread_depth_fl'] },
  { key: 'tread_depth_fr', required: false, headerAliases: ['tread_depth_fr'] },
  { key: 'tread_depth_rl', required: false, headerAliases: ['tread_depth_rl'] },
  { key: 'tread_depth_rr', required: false, headerAliases: ['tread_depth_rr'] },
  { key: 'dot_code_fl', required: false, headerAliases: ['dot_code_fl'] },
  { key: 'dot_code_fr', required: false, headerAliases: ['dot_code_fr'] },
  { key: 'dot_code_rl', required: false, headerAliases: ['dot_code_rl'] },
  { key: 'dot_code_rr', required: false, headerAliases: ['dot_code_rr'] },
  { key: 'condition_notes', required: false, headerAliases: ['condition_notes', 'zustandshinweise'] },
  { key: 'status', required: true, headerAliases: ['status'] },
  { key: 'stored_since', required: false, headerAliases: ['stored_since', 'eingelagert seit'] },
  { key: 'last_change_on', required: false, headerAliases: ['last_change_on', 'letzte änderung'] },
  { key: 'planned_swap_on', required: false, headerAliases: ['planned_swap_on', 'geplanter wechsel'] },
]

export const VENDOR_IMPORT_FIELDS: ImportFieldDefinition[] = [
  { key: 'external_id', required: false, headerAliases: ['external_id', 'lieferanten-nr'] },
  { key: 'name', required: true, headerAliases: ['name', 'lieferantenname'] },
  { key: 'account_number', required: false, headerAliases: ['account_number', 'kontonummer'] },
  { key: 'email', required: false, headerAliases: ['email', 'e-mail', 'mail', 'mailadresse'] },
  { key: 'address_street', required: false, headerAliases: ['address_street', 'straße'] },
  { key: 'address_zip', required: false, headerAliases: ['address_zip', 'plz'] },
  { key: 'address_city', required: false, headerAliases: ['address_city', 'ort'] },
  { key: 'address_country', required: false, headerAliases: ['address_country', 'land'] },
  { key: 'supported_brands', required: false, headerAliases: ['supported_brands', 'marken'] },
  { key: 'phone', required: false, headerAliases: ['phone', 'telefon', 'tel'] },
  { key: 'contact_name', required: false, headerAliases: ['contact_name', 'ansprechpartner', 'kontaktperson', 'contact person'] },
  { key: 'contact_role', required: false, headerAliases: ['contact_role', 'ansprechpartner funktion', 'contact role'] },
  { key: 'contact_phone', required: false, headerAliases: ['contact_phone', 'ansprechpartner telefon', 'contact phone'] },
  { key: 'contact_email', required: false, headerAliases: ['contact_email', 'ansprechpartner e-mail', 'contact email'] },
  { key: 'vat_id', required: false, headerAliases: ['vat_id', 'uid', 'ust-id', 'vat id'] },
  { key: 'iban', required: false, headerAliases: ['iban'] },
  { key: 'bic', required: false, headerAliases: ['bic'] },
  { key: 'own_customer_number', required: false, headerAliases: ['own_customer_number', 'unsere kundennummer', 'kundennummer', 'kundennr', 'customer number'] },
  { key: 'payment_term_days', required: false, headerAliases: ['payment_term_days', 'zahlungsziel tage', 'zahlungsziel'] },
  { key: 'skonto_days', required: false, headerAliases: ['skonto_days', 'skonto tage', 'skontotage'] },
  { key: 'skonto_percent', required: false, headerAliases: ['skonto_percent', 'skonto prozent', 'skonto %', 'skonto'] },
]

export const PART_IMPORT_FIELDS: ImportFieldDefinition[] = [
  { key: 'external_id', required: true, headerAliases: ['external_id', 'teile-nr'] },
  { key: 'sku', required: true, headerAliases: ['sku', 'artikelnummer'] },
  { key: 'name', required: true, headerAliases: ['name', 'bezeichnung'] },
  { key: 'unit', required: true, headerAliases: ['unit', 'einheit'] },
  { key: 'cost_price', required: false, headerAliases: ['cost_price', 'einkaufspreis', 'einkaufspreis netto'] },
  { key: 'retail_price', required: true, headerAliases: ['retail_price', 'verkaufspreis', 'verkaufspreis netto'] },
  { key: 'ean', required: false, headerAliases: ['ean'] },
  { key: 'make', required: false, headerAliases: ['make', 'marke'] },
  { key: 'revenue_group_code', required: false, headerAliases: ['revenue_group_code', 'erlösgruppe'] },
  { key: 'vendor_external_id', required: false, headerAliases: ['vendor_external_id', 'lieferanten-nr'] },
  { key: 'vendor_part_no', required: false, headerAliases: ['vendor_part_no', 'lieferanten-artikelnummer'] },
  { key: 'superseded_by_external_id', required: false, headerAliases: ['superseded_by_external_id', 'ersetzt durch'] },
  { key: 'core_charge_net', required: false, headerAliases: ['core_charge_net', 'altteilpfand'] },
  { key: 'is_core_part', required: false, headerAliases: ['is_core_part', 'pfandteil'] },
]

export const LEGACY_OPEN_ITEM_IMPORT_FIELDS: ImportFieldDefinition[] = [
  { key: 'external_id', required: true, headerAliases: ['external_id'] },
  { key: 'document_external_id', required: false, headerAliases: ['document_external_id'] },
  { key: 'customer_external_id', required: true, headerAliases: ['customer_external_id'] },
  { key: 'legal_entity_code', required: true, headerAliases: ['legal_entity_code'] },
  { key: 'site_code', required: false, headerAliases: ['site_code'] },
  { key: 'doc_type', required: true, headerAliases: ['doc_type'] },
  { key: 'doc_no', required: true, headerAliases: ['doc_no'] },
  { key: 'doc_date', required: true, headerAliases: ['doc_date'] },
  { key: 'due_date', required: false, headerAliases: ['due_date'] },
  { key: 'currency', required: true, headerAliases: ['currency'] },
  { key: 'original_amount', required: true, headerAliases: ['original_amount'] },
  { key: 'remaining_amount', required: true, headerAliases: ['remaining_amount'] },
  { key: 'balance_as_of', required: true, headerAliases: ['balance_as_of'] },
  { key: 'instalments', required: false, headerAliases: ['instalments'] },
  { key: 'legal_hold', required: false, headerAliases: ['legal_hold'] },
]

const PART_AND_SITE_IMPORT_FIELDS: ImportFieldDefinition[] = [
  {
    key: 'part_number',
    required: true,
    headerAliases: ['artikelnummer', 'sku', 'teilenummer', 'part number', 'part_number'],
  },
  {
    key: 'site_code',
    required: true,
    headerAliases: ['site_code', 'standort-code', 'site code', 'standort'],
  },
]

const PART_SITE_SETTING_IMPORT_FIELDS: ImportFieldDefinition[] = [
  ...PART_AND_SITE_IMPORT_FIELDS,
  {
    key: 'min_stock',
    required: false,
    headerAliases: ['mindestbestand', 'minimum stock', 'min_stock'],
  },
  {
    key: 'refill_to',
    required: false,
    headerAliases: ['auffüllen auf', 'refill up to', 'refill_to', 'auffüllmenge'],
  },
]

const PART_SITE_HISTORY_IMPORT_FIELDS: ImportFieldDefinition[] = [
  ...PART_AND_SITE_IMPORT_FIELDS,
  {
    key: 'last_issue_date',
    required: false,
    headerAliases: ['letzter abgang', 'last issue', 'last_issue_date', 'letzter verkauf'],
  },
  {
    key: 'last_receipt_date',
    required: false,
    headerAliases: ['letzter zugang', 'last receipt', 'last_receipt_date'],
  },
  {
    key: 'first_receipt_date',
    required: false,
    headerAliases: ['erster zugang', 'first receipt', 'first_receipt_date'],
  },
]

const PART_SITE_MONTHLY_QUANTITY_IMPORT_FIELDS: ImportFieldDefinition[] = [
  ...PART_AND_SITE_IMPORT_FIELDS,
  { key: 'month', required: true, headerAliases: ['monat', 'month'] },
  { key: 'quantity', required: true, headerAliases: ['abgang', 'issued', 'quantity', 'menge'] },
]

const STOCK_OPENING_IMPORT_FIELDS: ImportFieldDefinition[] = [
  { key: 'external_id', required: true, headerAliases: ['external_id'] },
  { key: 'part_external_id', required: true, headerAliases: ['part_external_id', 'teile-nr'] },
  { key: 'site_code', required: true, headerAliases: ['site_code', 'standort'] },
  { key: 'bin_code', required: true, headerAliases: ['bin_code', 'lagerplatz'] },
  { key: 'quantity', required: true, headerAliases: ['quantity', 'menge', 'bestand'] },
  { key: 'unit_cost', required: true, headerAliases: ['unit_cost', 'einstandspreis', 'ek'] },
]

export const VEHICLE_STOCK_OPENING_IMPORT_FIELDS: ImportFieldDefinition[] = [
  { key: 'external_id', required: true, headerAliases: ['external_id'] },
  { key: 'vehicle_external_id', required: true, headerAliases: ['vehicle_external_id'] },
  { key: 'site_code', required: true, headerAliases: ['site_code'] },
  { key: 'location_code', required: false, headerAliases: ['location_code'] },
  { key: 'inventory_role', required: true, headerAliases: ['inventory_role'] },
  { key: 'tax_basis', required: true, headerAliases: ['tax_basis'] },
  { key: 'received_on', required: true, headerAliases: ['received_on'] },
  { key: 'purchase_price', required: true, headerAliases: ['purchase_price'] },
  { key: 'seller_vendor_external_id', required: false, headerAliases: ['seller_vendor_external_id'] },
  { key: 'seller_customer_external_id', required: false, headerAliases: ['seller_customer_external_id'] },
  { key: 'seller_invoice_number', required: false, headerAliases: ['seller_invoice_number'] },
]

export const VEHICLE_STOCK_OPENING_COST_IMPORT_FIELDS: ImportFieldDefinition[] = [
  { key: 'external_id', required: true, headerAliases: ['external_id'] },
  { key: 'opening_external_id', required: true, headerAliases: ['opening_external_id'] },
  { key: 'posting_date', required: true, headerAliases: ['posting_date'] },
  { key: 'amount', required: true, headerAliases: ['amount'] },
  { key: 'cost_category', required: true, headerAliases: ['cost_category'] },
  { key: 'notes', required: false, headerAliases: ['notes'] },
]

const IMPORT_FIELDS_BY_ENTITY: Record<ImportEntityTypeUi, ImportFieldDefinition[]> = {
  CUSTOMER: CUSTOMER_IMPORT_FIELDS,
  VEHICLE: VEHICLE_IMPORT_FIELDS,
  SUPPLIER_PRICE_LIST: SUPPLIER_PRICE_LIST_IMPORT_FIELDS,
  LABOR_OPERATION: LABOR_OPERATION_IMPORT_FIELDS,
  VENDOR: VENDOR_IMPORT_FIELDS,
  PART: PART_IMPORT_FIELDS,
  PART_SITE_SETTING: PART_SITE_SETTING_IMPORT_FIELDS,
  PART_SITE_HISTORY: PART_SITE_HISTORY_IMPORT_FIELDS,
  PART_SITE_MONTHLY_QUANTITY: PART_SITE_MONTHLY_QUANTITY_IMPORT_FIELDS,
  TYRE_SET: TYRE_SET_IMPORT_FIELDS,
  STOCK_OPENING_BALANCE: STOCK_OPENING_IMPORT_FIELDS,
  LEGACY_OPEN_ITEM: LEGACY_OPEN_ITEM_IMPORT_FIELDS,
  VEHICLE_STOCK_OPENING: VEHICLE_STOCK_OPENING_IMPORT_FIELDS,
  VEHICLE_STOCK_OPENING_COST: VEHICLE_STOCK_OPENING_COST_IMPORT_FIELDS,
}

export function getImportFieldsForEntity(entityType: ImportEntityTypeUi): ImportFieldDefinition[] {
  return IMPORT_FIELDS_BY_ENTITY[entityType]
}

export function formatFieldLabel(entityType: ImportEntityTypeUi, field: ImportFieldDefinition): string {
  return formatImportFieldLabel(entityType, field.key)
}

/** DE/EN labels used to match CSV headers during import mapping suggestions. */
export function importFieldHeaderLabelCandidates(
  entityType: ImportEntityTypeUi,
  fieldKey: string,
): string[] {
  const segment = importFieldSegmentForEntity(entityType)
  const deFields = deEnums.importField[segment] as Record<string, string>
  const enFields = enEnums.importField[segment] as Record<string, string>
  return [deFields[fieldKey], enFields[fieldKey]]
}

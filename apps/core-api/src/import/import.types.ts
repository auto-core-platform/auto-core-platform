import type { ImportPriceCheck } from './import-price-check.js';
import type { CustomerTermsFields } from './customer-import.terms.js';
import type { ImportEntityType, ImportRowAction } from '@prisma/client';

export type ImportJobOptions = {
  update_existing?: boolean;
  fill_empty_only?: boolean;
  allow_missing_vin?: boolean;
  invalid_vat_as_error?: boolean;
  create_new_catalog_items?: boolean;
  /** Supplier price list: also write part prices when the supplier is not the part's main supplier. */
  use_as_part_price?: boolean;
  /** Supplier price list: brand of every row when the file has no brand column. */
  brand_id?: number;
  /** Supplier price list: parts without a brand get the brand of their row. */
  confirm_unbranded_brand?: boolean;
  /** Supplier price list: the file's UVP excludes VAT (default: it includes VAT). */
  rrp_is_net?: boolean;
  include_returned_history?: boolean;
  allow_bin_label_only?: boolean;
  accept_all_price_jumps?: boolean;
  accept_all_price_losses?: boolean;
  accepted_loss_row_numbers?: number[];
  accepted_row_numbers?: number[];
  /** Customer and vendor import: rows merged into the record that already holds their e-mail. */
  same_customer_row_numbers?: number[];
  /** Legacy open items: confirms that an older file replaces the newer current snapshot. */
  accept_older_snapshot?: boolean;
  /** Legacy open items: confirms a large drop or a change of source system against the current snapshot. */
  accept_snapshot_replacement?: boolean;
  price_jump_threshold_percent?: number;
  /** The user's answer to "1.200: 1200 or 1,20?", for the columns the file leaves open. */
  ambiguous_number_reading?: 'thousands' | 'decimal';
  /** Set by the server: fields whose "1.200" means 1200. */
  thousands_dot_fields?: string[];
  vendor_id?: string;
  /** Labor operations: code prefix per make (normalised make to prefix, for example `MB-`). */
  labor_make_prefixes?: Record<string, string>;
  /** Migration cutover day (`YYYY-MM-DD`): the canonical manifest's, else the request's option. */
  cutover_date?: string;
  /** Stock opening: missing bins are created under the site (default) or mapped to `default_location_code`. */
  missing_bin_mode?: 'create' | 'default_location';
  /** Stock opening: site-local code of the location that receives rows with an unknown bin. */
  default_location_code?: string;
  /** Stock opening: manifest control stock value (`0.00`) the dry-run total is compared with. */
  stock_value_control?: string;
  /** Legacy invoices: manifest control sums per year-month the dry-run totals are compared with. */
  document_totals_control?: ImportDocumentTotalsControl[];
  /** Open orders: quotes are left out (default) or taken over as an order with a draft estimate. */
  open_order_quotes?: 'skip' | 'draft_estimate';
  /** Open orders: only quotes from this day on (`YYYY-MM-DD`) are taken over. */
  open_order_quotes_from?: string;
  /** Open orders: an imported order that was cancelled in ACP is imported again as a new order. */
  open_order_reimport_cancelled?: boolean;
  /** Open orders: VAT rate in percent per tax code of the file, for codes ACP does not read itself. */
  open_order_tax_codes?: Record<string, number>;
  /** GDPR activity filter (on by default for incadea sources). */
  gdpr_activity_filter?: boolean;
  apply_failure_reason?:
    'retry_exhausted' | 'poison_cap' | 'apply_error' | 'apply_seq_missing';
  /** Import error code of the request that failed the job, when it carried one. */
  apply_failure_code?: string;
  apply_failure_message?: string;
  /** Present only while a re-apply is being locked; copied onto the worker and then removed. */
  technical_retry_row_nos?: number[];
  /** ERROR rows whose code is technical. Set on read for an APPLIED job. */
  technical_error_rows?: number;
};

/** Manifest control sum of one year-month and document type (legacy invoices and credit memos). */
export type ImportDocumentTotalsControl = {
  year_month: string;
  doc_type: 'INVOICE' | 'CREDIT_MEMO';
  row_count: number;
  net: string;
  vat: string;
  gross: string;
};

/** Dry-run totals of one year-month and document type with the difference to the control sum. */
export type ImportDocumentTotalsBucket = ImportDocumentTotalsControl & {
  control: Omit<ImportDocumentTotalsControl, 'year_month' | 'doc_type'> | null;
  difference: Omit<
    ImportDocumentTotalsControl,
    'year_month' | 'doc_type'
  > | null;
};

/**
 * Why an order differs, where the file shows it: one of its rows was refused, it has no lines in the file, or a
 * discount was rounded into the unit price.
 */
export const IMPORT_OPEN_ORDER_REASONS = [
  'LINE_REFUSED',
  'NO_LINES',
  'ROUNDING',
] as const;
export type ImportOpenOrderReason = (typeof IMPORT_OPEN_ORDER_REASONS)[number];

export type ImportOpenOrderDifference = {
  external_id: string;
  order_number: string;
  /** Net total the order file announced; null when its rows are no longer stored. */
  expected_net: string | null;
  /** Net total ACP will bill, internal work included. */
  planned_net: string;
  task_count: number;
  /** Lines with a price, in ACP and in this file. */
  line_count: number;
  /** Null when the file does not show the reason. */
  reason: ImportOpenOrderReason | null;
};

/** Imported orders still open, and orders without lines whatever became of them, compared with the order file. */
export type ImportOpenOrderCheck = {
  checked: number;
  differing: number;
  /** At most 200 of them, orders without lines first. */
  orders: ImportOpenOrderDifference[];
};

export type ImportVehicleStockTotals = {
  groups: Array<{
    site_code: string;
    inventory_role: string;
    tax_basis: string;
    count: number;
    /** Purchase price as in the file. */
    purchase_price: string;
    /** Price without deductible VAT, plus cost rows. */
    net_value: string;
    without_price: number;
  }>;
  /** AUT-4697: payer, leasing and driver rows of these cars that end with the import. */
  ended_parties?: number;
  /** Cars to check in the yard before the import. */
  cars_without_price: Array<{
    external_id: string;
    vin: string | null;
    days_in_stock: number;
  }>;
};

export type ImportJobTotals = {
  rows: number;
  create: number;
  update: number;
  skip: number;
  error: number;
  flagged_jumps?: number;
  /** Customer rows whose e-mail another customer uses too (AUT-4311). */
  shared_email?: number;
  /** Vehicle rows that create a vehicle without a model year (AUT-4306). */
  unknown_year?: number;
  price_below_cost?: number;
  price_no_markup?: number;
  /** Supplier price list dry run: updated rows that change only the supplier's article. */
  supplier_offer_only?: number;
  /** Supplier price list dry run: rows waiting for the brand confirmation of a part. */
  brand_unconfirmed?: number;
  /** Stock opening dry-run valuation against the manifest control sum. */
  stock_value?: {
    total: string;
    control: string | null;
    difference: string | null;
  };
  /** Stock opening: rows refused because an opening of another cutover date is still in stock. */
  opening_other_date?: { rows: number; cutover_dates: string[] };
  /** Legacy invoice dry-run totals per year-month against the manifest control sums. */
  document_totals?: ImportDocumentTotalsBucket[];
  /** Open order lines: imported open orders that would not bill what the file announced. */
  open_orders?: ImportOpenOrderCheck;
  custom_field_counts?: Record<string, number>;
  /** Vehicle stock opening: dry-run number and value by site, kind and tax scheme. */
  vehicle_stock?: ImportVehicleStockTotals;
  /** Legacy open items: the file compared with the current snapshot of its legal entity. */
  open_items_comparison?: OpenItemSnapshotComparison;
};

export type OpenItemSnapshotComparison = {
  current_count: number;
  current_sum: string;
  current_as_of: string | null;
  current_sources: string[];
  incoming_count: number;
  incoming_sum: string;
  removed: number;
  added: number;
  changed: number;
  /** More than half of the current items are not in the file. */
  large_drop: boolean;
  source_changed: boolean;
};

export type ImportRowIssue = {
  code: string;
  message: string;
  field?: string;
  /** Values the web interpolates into the translated text of `code`. */
  params?: Record<string, string>;
};

export type NormalizedCustomerRow = CustomerTermsFields & {
  external_id: string;
  type: 'PRIVATE' | 'COMPANY';
  company_name: string | null;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  phone_mobile?: string;
  phone_home?: string;
  phone_work?: string;
  phone_other?: string;
  vat_id: string | null;
  address_street: string | null;
  address_zip: string | null;
  address_city: string | null;
  address_country: string | null;
  labor_price_group_code?: string;
  /** Payer of this customer's invoices; resolved in a second pass once all customers exist. */
  bill_to_external_id?: string;
  /** Set on a payer whose dependents come earlier in the file; apply links them once the payer exists. */
  has_deferred_bill_to_dependents?: true;
  custom_fields?: Record<string, unknown>;
  legacy_restricted?: boolean;
  legacy_restricted_reason?: string | null;
  privacy_objection?: boolean;
  mail_stop?: boolean;
  gdpr_skip?: ImportRowIssue;
};

export type NormalizedLaborFitmentRow = {
  make: string;
  model: string;
  year_from?: number | null;
  year_to?: number | null;
  engine_code?: string | null;
};

export type NormalizedLaborOperationRow = {
  external_id: string;
  code: string;
  description: string;
  /** As in the file: decimal hours, converted to AW when planned. */
  standard_hours: number;
  /** AUT-4352: the time cell was empty; an existing operation keeps its time. */
  time_empty?: boolean;
  hourly_rate: number;
  internal_cost: number | null;
  fixed_price_net?: number;
  category_name: string | null;
  category_id: string | null;
  fitment: NormalizedLaborFitmentRow | null;
  /** Source make; with it, `code` is the prefixed code. */
  make?: string | null;
  /** Code as delivered by the source, before the make prefix. */
  source_code?: string;
};

export type NormalizedSupplierPriceListRow = {
  supplier_article_no: string;
  ean: string | null;
  description: string;
  brand: string | null;
  cost_price: number;
  rrp: number | null;
  unit: string;
};

/**
 * A preview row of a supplier price list as stored on the job row. The preview writes it and
 * the apply reads it, so both use the same field names.
 */
export type SupplierPriceListPreviewRow = Omit<
  NormalizedSupplierPriceListRow,
  'rrp'
> & {
  brand_id: number | null;
  retail_price: number;
  rrp: number | null;
  /** Catalog prices at preview time; null means the part had none. */
  old_cost_price: number | null;
  old_retail_price: number | null;
  cost_change_percent: number | null;
  retail_change_percent: number | null;
  price_jump_flagged: boolean;
  price_scope: 'PART' | 'SUPPLIER_ONLY';
  match_method: 'EAN' | 'VENDOR_ARTICLE_NO' | 'SKU' | null;
  price_check: ImportPriceCheck | null;
};

export type DryRunRowResult = {
  row_no: number;
  external_id: string | null;
  action: ImportRowAction;
  entity_id: string | null;
  errors: ImportRowIssue[];
  warnings: ImportRowIssue[];
  normalized: Record<string, unknown> | null;
};

export type ImportTemplateDefinition = {
  entity_type: ImportEntityType;
  fields: Array<{ key: string; label_de: string; required: boolean }>;
  csv_header: string;
  /** One filled line below the header of the downloaded template (`;`-separated). */
  example_row?: string;
};

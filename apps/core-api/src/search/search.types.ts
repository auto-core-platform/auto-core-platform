export const SEARCH_RESULT_TYPES = [
  'customer',
  'vehicle',
  'stock_vehicle',
  'tyre_set',
  'workshop_order',
  'mechanic_task',
  'appointment',
  'booking_request',
  'estimate',
  'sales_order',
  'vehicle_sale',
  'invoice',
  'credit_note',
  'legacy_open_item',
  'part',
  'labor_operation',
  'vendor',
  'purchase_order',
  'purchase_invoice',
  'stock_transfer',
  'inventory_count',
  'vehicle_notice',
  'employee',
  'user',
  'legal_entity',
  'site',
] as const;

export type SearchResultType = (typeof SEARCH_RESULT_TYPES)[number];

export type SearchQueryKind =
  'uuid' | 'email' | 'vin' | 'phone' | 'number' | 'plate' | 'name';

export interface ParsedSearchQuery {
  /** Trimmed input with inner whitespace collapsed. */
  text: string;
  kind: SearchQueryKind;
  /** Normalised plate when the input is plate-shaped, even if `kind` is `number`. */
  plate: string | null;
  /** Upper-cased VIN fragment (6 to 17 VIN-charset characters), matched as prefix or suffix. */
  vin: string | null;
  /** Letters-only document prefix such as "WO" or "RE-": matched as start of a document number. */
  documentPrefix: string | null;
  /** Whitespace-separated words, capped like the workshop name search. */
  terms: string[];
}

export interface SearchResult {
  type: SearchResultType;
  id: string;
  title: string;
  subtitle: string | null;
  href: string;
  score: number;
  /** Similarity hit for a probable typo, shown as "Did you mean". */
  fuzzy?: true;
  siteId?: string;
  /** Parts only: available quantity at the active site (no staging or transit). */
  availableQuantity?: number;
  /** Parts only: bin with the most available stock at the active site. */
  binLocation?: string | null;
  /** Parts only: number of further bins with available stock. */
  binLocationMore?: number;
  /** Parts only: open quantity on order or in transit to the active site. */
  onOrderQuantity?: number;
  /** Parts only: deactivated, sellable while stock is left (AUT-3143). */
  discontinued?: true;
  /** Vendors only: deactivated, listed after the active hits (AUT-3716). */
  inactive?: true;
}

/** Sites the caller may see: `siteIds` are active memberships of the current tenant, never request input. */
export interface SiteScope {
  activeSiteId: string | null;
  siteIds: string[];
}

export interface SearchContext {
  /** From the tenant context only. */
  tenantId: string;
  role: string;
  /** Signed-in user, for providers that scope hits to the caller's own employee record. */
  authUser: { userId: string; email: string } | null;
  query: ParsedSearchQuery;
  limit: number;
  /** Language of dates in hit subtitles. */
  lang: 'de' | 'en';
  /** Resolved on first call only, so providers without a site rule cost no site queries. */
  getSiteScope: () => Promise<SiteScope>;
}

export interface SearchProvider {
  readonly type: SearchResultType;
  /** Session roles that may receive this type; enforced by SearchService. */
  readonly allowedRoles: readonly string[];
  search(ctx: SearchContext): Promise<SearchResult[]>;
}

/** Injection token holding the ordered provider list (a later ticket can filter it per tenant). */
export const SEARCH_PROVIDERS = Symbol('SEARCH_PROVIDERS');

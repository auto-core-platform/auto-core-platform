import { fetchJsonWithAuth } from "./api-error";
import { eInvoiceKeys } from './e-invoice'
import { purchaseOrderKeys } from './purchase-orders'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { siteKeys } from './sites'
import { tenantMemberKeys } from './tenant-members'

export type LegalEntitySellerReadiness = {
  is_ready: boolean
  missing_fields: string[]
}

export type ShopSuppliesBase = 'LABOR' | 'PARTS' | 'BOTH'

export type LegalEntityRecord = {
  id: string
  tenant_id: string
  name: string
  country_iso: 'AT' | 'DE'
  is_active: boolean
  address_street: string | null
  address_line2: string | null
  address_zip: string | null
  address_city: string | null
  tax_number: string | null
  vat_id: string | null
  iban: string | null
  bic: string | null
  bank_name: string | null
  email: string | null
  phone: string | null
  registration_number: string | null
  registration_court: string | null
  representatives: string | null
  payment_terms_days: number
  payment_terms_text: string | null
  shop_supplies_enabled: boolean
  shop_supplies_percent: string | null
  shop_supplies_base: ShopSuppliesBase
  shop_supplies_cap_net: string | null
  /** AUT-3368: own limit of invoices without customer data; null = statutory. */
  small_amount_invoice_limit?: string | null
  shop_supplies_revenue_group: string | null
  /** AUT-644: AT only, off by default. */
  at_core_value_taxation: boolean
  freight_in_inventory_cost: boolean
  /** AUT-4906: off by default. */
  print_service_advisor: boolean
  /** AUT-4909: signed repair order at drop-off. */
  repair_order_requirement: 'OFF' | 'REMIND' | 'REQUIRED'
  seller_readiness: LegalEntitySellerReadiness
  rksv_mode: 'OFF' | 'UNKNOWN' | 'REQUIRED_EXTERNAL_KASSE' | 'REQUIRED_ACP_RKSV' | 'REQUIRED_ACP_TSE'
  vat_taxation?: 'AGREED' | 'RECEIVED' | null
}

export type UpdateLegalEntityPayload = {
  id: string
  name?: string
  isActive?: boolean
  addressStreet?: string | null
  addressLine2?: string | null
  addressZip?: string | null
  addressCity?: string | null
  taxNumber?: string | null
  vatId?: string | null
  iban?: string | null
  bic?: string | null
  bankName?: string | null
  email?: string | null
  phone?: string | null
  registrationNumber?: string | null
  registrationCourt?: string | null
  representatives?: string | null
  paymentTermsDays?: number
  paymentTermsText?: string | null
  freightInInventoryCost?: boolean
  printServiceAdvisor?: boolean
  repairOrderRequirement?: LegalEntityRecord['repair_order_requirement']
  shopSuppliesEnabled?: boolean
  /** AUT-644: AT only. */
  atCoreValueTaxation?: boolean
  shopSuppliesPercent?: number | null
  shopSuppliesBase?: ShopSuppliesBase
  shopSuppliesCapNet?: number | null
  smallAmountInvoiceLimit?: number | null
  shopSuppliesRevenueGroup?: string | null
  rksvMode?: LegalEntityRecord['rksv_mode']
  vatTaxation?: LegalEntityRecord['vat_taxation']
}

export type AdminSiteRecord = {
  id: string
  tenant_id: string
  legal_entity_id: string
  code: string
  name: string
  address_street?: string | null
  address_city?: string | null
  address_zip?: string | null
  timezone?: string
  holiday_country_iso?: string
  holiday_subdivision_code?: string | null
  parts_pickup_reminder_days?: number
  is_active: boolean
  legal_entity?: {
    id: string
    name: string
    country_iso: string
  }
  _count?: {
    memberships: number
    bays: number
    storageLocations: number
  }
}

export type CreateSitePayload = {
  legalEntityId: string
  code: string
  name: string
  addressStreet?: string
  addressZip?: string
  addressCity?: string
  timezone?: string
  holidayCountryIso?: 'AT' | 'DE'
  holidaySubdivisionCode?: string
}

export type UpdateSitePayload = {
  id: string
  name?: string
  addressStreet?: string
  addressZip?: string
  addressCity?: string
  timezone?: string
  holidayCountryIso?: 'AT' | 'DE'
  holidaySubdivisionCode?: string
  isActive?: boolean
  partsPickupReminderDays?: number
}

export type SiteMembershipRecord = {
  id: string
  tenant_id: string
  user_id: string
  site_id: string
  is_active: boolean
  user: {
    id: string
    email: string
    firstName: string | null
    lastName: string | null
  }
  tenantMember: {
    role: string
    is_active: boolean
  }
}

export type AccountingMappingRule = {
  sourceCategoryKey: string
  sourceCategoryLabel: string
  taxMode: 'STANDARD' | 'MARGIN_SCHEME'
  taxRate: string
  revenueAccount: string
  taxTreatment: 'automatic' | 'manual_bu'
  buKey?: string | null
}

export type SourceCategoryDefinition = {
  key: string
  label: string
  taxMode: 'STANDARD' | 'MARGIN_SCHEME'
  taxRate: string
  suggestedRevenueAccount: string | null
}

export type AccountingProfileReadiness = {
  is_ready: boolean
  missing_fields: string[]
  unmapped_categories: string[]
}

export type AccountingSerializerParams = {
  bookingRowsPerLine?: boolean | null
  /** Expense account for incoming bills (DATEV and RZL), 1 to 9 digits. */
  purchaseExpenseAccount?: string | null
  /** AUT-3274: expense account per cost type of bill lines. */
  purchaseCostTypeAccounts?: Partial<Record<string, string | null>> | null
  /** Vehicle stock account of purchased dealer vehicles, 1 to 9 digits (AUT-4417). */
  vehiclePurchaseStockAccount?: string | null
  vehicleWorkAccount?: string | null
  vehicleExternalCostAccount?: string | null
  vehicleCostOfSaleAccount?: string | null
  /** Payable account of private vehicle sellers, 1 to 9 digits (AUT-4417). */
  vehiclePurchaseSellerAccount?: string | null
  /** Inventory account (Bestandskonto) of stock bookings, 1 to 9 digits (AUT-2596). */
  stockAdjustmentStockAccount?: string | null
  /** Counter account (Bestandsveränderung/Aufwand) of stock bookings, 1 to 9 digits. */
  stockAdjustmentAccount?: string | null
  /** Non-VAT account for document rounding, 1 to 9 digits (AUT-2898). */
  roundingAccount?: string | null
  /** Non-VAT Steuercode of the rounding posting (RZL, BMD), 1 to 4 digits. */
  roundingSteuercode?: string | null
  /** Account of money paid in the buyer's name, 1 to 9 digits (AUT-4550). */
  passThroughAccount?: string | null
  /** Account of NoVA, 1 to 9 digits (AUT-4555). */
  novaAccount?: string | null
  /** Account of the loss of a bad debt, 1 to 9 digits (AUT-4237). */
  badDebtLossAccount?: string | null
  /** VAT correction account of a bad debt per rate (`vat20`, ...) and for margin VAT (`margin`). */
  badDebtTaxAccounts?: Partial<Record<string, string | null>> | null
  /** 'ACP' or 'BANK_STATEMENT': where customer bank payments are booked from (AUT-4531). */
  customerPaymentSource?: string | null
  /** Bank or transit account of customer payments and refunds, 1 to 9 digits. */
  customerPaymentAccount?: string | null
  /** Clearing account of customer credit offsets, 1 to 9 digits. */
  customerOffsetAccount?: string | null
  /** Other stored keys (margin scheme, ...) travel through a save unchanged. */
  [key: string]: unknown
  rzl?: {
    firmNumber?: string | null
    costCenterLength?: number | null
    steuercodes?: {
      vat20?: string | null
      vat13?: string | null
      vat10?: string | null
      icSupply?: string | null
      reverseCharge?: string | null
      export?: string | null
      thirdCountryService?: string | null
    }
  }
  datev?: {
    purchaseTaxKeys?: {
      intraCommunity19?: string | null
      intraCommunity7?: string | null
      reverseCharge19?: string | null
      reverseCharge7?: string | null
    }
    thirdCountryExpenseAccount?: string | null
    writeSupplyPeriod?: boolean
  }
}

export type AccountingProfileRecord = {
  id: string
  tenant_id: string
  legal_entity_id: string
  version: number
  is_enabled: boolean
  profile_code: string | null
  format_version: string | null
  chart: string | null
  account_length: number | null
  advisor_number: string | null
  client_number: string | null
  fiscal_year_start_month: number | null
  default_debtor_account: string | null
  serializer_params: AccountingSerializerParams
  serializer_released: boolean
  export_missing_fields: string[]
  mapping_rules: AccountingMappingRule[]
  required_source_categories: SourceCategoryDefinition[]
  optional_source_categories: SourceCategoryDefinition[]
  mapping_readiness: AccountingProfileReadiness
  issuance_unmapped_tax_rates: string[]
}

export type UpdateAccountingProfilePayload = {
  legalEntityId: string
  expectedVersion: number
  profileCode?: string | null
  formatVersion?: string | null
  chart?: string | null
  accountLength?: number | null
  advisorNumber?: string | null
  clientNumber?: string | null
  fiscalYearStartMonth?: number | null
  defaultDebtorAccount?: string | null
  mappingRules?: AccountingMappingRule[]
  serializerParams?: AccountingSerializerParams
  isEnabled?: boolean
}

export const siteAdminKeys = {
  all: ['site-admin'] as const,
  legalEntities: () => [...siteAdminKeys.all, 'legal-entities'] as const,
  legalEntity: (id: string) => [...siteAdminKeys.all, 'legal-entity', id] as const,
  accountingProfiles: () => [...siteAdminKeys.all, 'accounting-profile'] as const,
  accountingProfile: (legalEntityId: string) =>
    [...siteAdminKeys.all, 'accounting-profile', legalEntityId] as const,
  sites: (includeInactive = true) =>
    [...siteAdminKeys.all, 'sites', { includeInactive }] as const,
  memberships: (siteId: string) =>
    [...siteAdminKeys.all, 'memberships', siteId] as const,
}

export function useLegalEntities(options: { enabled?: boolean } = {}) {
  return useQuery<LegalEntityRecord[]>({
    enabled: options.enabled ?? true,
    queryKey: siteAdminKeys.legalEntities(),
    queryFn: async () => {
      return fetchJsonWithAuth(
        "/api/legal-entities",
        "Failed to load legal entities",
      );
    },
  });
}

export function useCreateLegalEntity() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (payload: { name: string; countryIso: "AT" | "DE" }) => {
      return fetchJsonWithAuth<LegalEntityRecord>(
        "/api/legal-entities",
        "Failed to create legal entity",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: siteAdminKeys.legalEntities() })
    },
  });
}

export function useUpdateLegalEntity() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (payload: UpdateLegalEntityPayload) => {
      const { id, ...body } = payload
      return fetchJsonWithAuth<LegalEntityRecord>(
        `/api/legal-entities/${id}`,
        "Failed to update legal entity",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
    },
    onSuccess: (entity) => {
      queryClient.setQueryData(siteAdminKeys.legalEntity(entity.id), entity)
      queryClient.invalidateQueries({ queryKey: siteAdminKeys.legalEntities() })
      // The e-invoice card lists missing IBAN, phone and address from this master data.
      queryClient.invalidateQueries({ queryKey: eInvoiceKeys.seller(entity.id) })
      queryClient.invalidateQueries({ queryKey: siteAdminKeys.all })
    },
  });
}

export function useAccountingProfile(legalEntityId: string | null) {
  return useQuery<AccountingProfileRecord>({
    queryKey: siteAdminKeys.accountingProfile(legalEntityId ?? ""),
    enabled: Boolean(legalEntityId),
    queryFn: async () => {
      return fetchJsonWithAuth(
        `/api/legal-entities/${legalEntityId}/accounting-profile`,
        "Failed to load accounting profile",
      );
    },
  });
}

export function useAccountingProfiles(legalEntityIds: readonly string[]) {
  return useQueries({
    queries: legalEntityIds.map((legalEntityId) => ({
      queryKey: siteAdminKeys.accountingProfile(legalEntityId),
      queryFn: () =>
        fetchJsonWithAuth<AccountingProfileRecord>(
          `/api/legal-entities/${legalEntityId}/accounting-profile`,
          "Failed to load accounting profile",
        ),
    })),
  })
}

export function useUpdateAccountingProfile() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (payload: UpdateAccountingProfilePayload) => {
      const { legalEntityId, ...body } = payload
      return fetchJsonWithAuth<AccountingProfileRecord>(
        `/api/legal-entities/${legalEntityId}/accounting-profile`,
        "Failed to update accounting profile",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
    },
    onSuccess: (profile) => {
      queryClient.setQueryData(
        siteAdminKeys.accountingProfile(profile.legal_entity_id),
        profile,
      )
    },
  });
}

export function useAdminSites(includeInactive = true, options: { enabled?: boolean } = {}) {
  return useQuery<AdminSiteRecord[]>({
    enabled: options.enabled ?? true,
    queryKey: siteAdminKeys.sites(includeInactive),
    queryFn: async () => {
      return fetchJsonWithAuth(
        `/api/sites?includeInactive=${includeInactive ? "true" : "false"}`,
        "Failed to load sites",
      );
    },
  });
}

export function useSiteMemberships(siteId: string | null) {
  return useQuery<SiteMembershipRecord[]>({
    queryKey: siteAdminKeys.memberships(siteId ?? ""),
    enabled: !!siteId,
    queryFn: async () => {
      return fetchJsonWithAuth(
        `/api/sites/${siteId}/memberships`,
        "Failed to load site memberships",
      );
    },
  });
}

export function useAddSiteMembership() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (payload: { siteId: string; userId: string }) => {
      return fetchJsonWithAuth(
        `/api/sites/${payload.siteId}/memberships`,
        "Failed to add site membership",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: payload.userId }),
        },
      );
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: siteAdminKeys.memberships(variables.siteId),
      })
      queryClient.invalidateQueries({ queryKey: siteAdminKeys.sites(true) })
      queryClient.invalidateQueries({ queryKey: siteKeys.me() })
      queryClient.invalidateQueries({ queryKey: tenantMemberKeys.all })
    },
  });
}

export function useRemoveSiteMembership() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (payload: { siteId: string; userId: string }) => {
      return fetchJsonWithAuth(
        `/api/sites/${payload.siteId}/memberships/${payload.userId}`,
        "Failed to remove site membership",
        { method: "DELETE" },
      );
    },
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({
        queryKey: siteAdminKeys.memberships(variables.siteId),
      })
      queryClient.invalidateQueries({ queryKey: siteAdminKeys.sites(true) })
      queryClient.invalidateQueries({ queryKey: siteKeys.me() })
      queryClient.invalidateQueries({ queryKey: tenantMemberKeys.all })
    },
  });
}

function useInvalidateSites() {
  const queryClient = useQueryClient()
  return () => {
    queryClient.invalidateQueries({ queryKey: siteAdminKeys.sites(true) })
    queryClient.invalidateQueries({ queryKey: siteKeys.me() })
    // AUT-3299: the order detail carries the site address the send dialog checks.
    queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all })
  }
}

export function useCreateSite() {
  const invalidate = useInvalidateSites()

  return useMutation({
    mutationKey: ['site-admin', 'create-site'],
    mutationFn: async (payload: CreateSitePayload) => {
      return fetchJsonWithAuth<AdminSiteRecord>('/api/sites', 'Failed to create site', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
    },
    onSuccess: invalidate,
  })
}

export function useUpdateSite() {
  const invalidate = useInvalidateSites()

  return useMutation({
    mutationKey: ['site-admin', 'update-site'],
    mutationFn: async ({ id, ...body }: UpdateSitePayload) => {
      return fetchJsonWithAuth<AdminSiteRecord>(`/api/sites/${id}`, 'Failed to update site', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    },
    onSuccess: invalidate,
  })
}

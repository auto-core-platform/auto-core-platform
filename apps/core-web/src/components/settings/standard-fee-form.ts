import type {
  SaveStandardFeePayload,
  StandardFee,
  StandardFeeChargeBasis,
  StandardFeeSiteSetting,
  StandardFeeTrigger,
} from '@/api/standard-fees'
import { parseLocalizedAmount } from '@/lib/euro-input'
import { formatQuantityLocalized } from '@/lib/format/display'

export type StandardFeeSiteForm = { siteId: string; price: string; disabled: boolean }

export type StandardFeeForm = {
  name: string
  netPrice: string
  taxRate: string
  revenueGroupId: string
  chargeBasis: StandardFeeChargeBasis
  triggers: StandardFeeTrigger[]
  sites: StandardFeeSiteForm[]
  /** Stored settings of sites the form does not show (inactive ones): saved as they are. */
  hiddenSites: StandardFeeSiteSetting[]
  isActive: boolean
}

const money = (value: number, language: string) =>
  formatQuantityLocalized(value.toFixed(2), language, { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function toStandardFeeForm(
  fee: StandardFee | null,
  siteIds: string[],
  defaultTaxRate: number,
  language: string,
): StandardFeeForm {
  return {
    name: fee?.name ?? '',
    netPrice: fee ? money(fee.netPrice, language) : '',
    taxRate: String(fee?.taxRate ?? defaultTaxRate),
    revenueGroupId: fee?.revenueGroupId == null ? '' : String(fee.revenueGroupId),
    chargeBasis: fee?.chargeBasis ?? 'PER_ORDER',
    triggers: fee?.triggers ?? [],
    sites: siteIds.map((siteId) => {
      const own = fee?.siteSettings.find((setting) => setting.siteId === siteId)
      return {
        siteId,
        price: own?.netPrice == null ? '' : money(own.netPrice, language),
        disabled: own?.disabled ?? false,
      }
    }),
    hiddenSites: (fee?.siteSettings ?? []).filter((setting) => !siteIds.includes(setting.siteId)),
    isActive: fee?.isActive ?? true,
  }
}

function parsePrice(text: string, language: string): number | null {
  const value = parseLocalizedAmount(text, language)
  return value === null || value < 0 ? null : Math.round(value * 100) / 100
}

export type StandardFeeFormIssue = 'name' | 'price' | 'sitePrice'

export function standardFeeFormIssue(form: StandardFeeForm, language: string): StandardFeeFormIssue | null {
  if (!form.name.trim()) return 'name'
  if (parsePrice(form.netPrice, language) === null) return 'price'
  const badSite = form.sites.some((site) => site.price.trim() && parsePrice(site.price, language) === null)
  return badSite ? 'sitePrice' : null
}

export function toStandardFeePayload(
  form: StandardFeeForm,
  legalEntityId: string,
  language: string,
  id?: string,
): SaveStandardFeePayload {
  return {
    ...(id ? { id } : {}),
    legalEntityId,
    name: form.name.trim(),
    netPrice: parsePrice(form.netPrice, language) ?? 0,
    taxRate: Number(form.taxRate),
    revenueGroupId: form.revenueGroupId ? Number(form.revenueGroupId) : null,
    chargeBasis: form.chargeBasis,
    triggers: form.triggers.map(({ kind, refId }) => ({ kind, refId })),
    siteSettings: [
      ...form.sites
        .filter((site) => site.disabled || site.price.trim())
        .map((site) => ({
          siteId: site.siteId,
          netPrice: site.price.trim() ? parsePrice(site.price, language) : null,
          disabled: site.disabled,
        })),
      ...form.hiddenSites,
    ],
    isActive: form.isActive,
  }
}

import type { LaborPackage, LaborPackageVersionPayload } from '@/api/labor-packages'

export type PackageItemType = 'LABOR' | 'PART' | 'TEXT'

export type PackageItemForm = {
  type: PackageItemType
  ref: string
  description: string
  quantity: string
  unitPrice: string
  /** Master-data price (hourly rate) of a picked operation; used when `unitPrice` is empty. */
  masterPrice: string
  /** AUT-4352: the master price is the operation's fixed price, billed once whatever the hours. */
  masterPriceIsFixed?: boolean
}

export type PackageVersionForm = {
  validFrom: string
  validTo: string
  fixedPriceNet: string
  fitMake: string
  fitModel: string
  fitYearFrom: string
  fitYearTo: string
  items: PackageItemForm[]
}

export type PackageVersionError = 'validFrom' | 'range' | 'price' | 'items' | 'quantity' | 'ref' | 'years'

export const emptyPackageItem = (type: PackageItemType = 'LABOR'): PackageItemForm => ({
  type,
  ref: '',
  description: '',
  quantity: '1',
  unitPrice: '',
  masterPrice: '',
})

export const emptyPackageVersion = (today: string): PackageVersionForm => ({
  validFrom: today,
  validTo: '',
  fixedPriceNet: '',
  fitMake: '',
  fitModel: '',
  fitYearFrom: '',
  fitYearTo: '',
  items: [emptyPackageItem()],
})

const num = (value: string): number => Number(value.replace(',', '.'))

export function validatePackageVersion(form: PackageVersionForm): PackageVersionError[] {
  const errors: PackageVersionError[] = []
  if (!form.validFrom) errors.push('validFrom')
  if (form.validTo && form.validFrom && form.validTo < form.validFrom) errors.push('range')
  if (form.fixedPriceNet.trim() && !(num(form.fixedPriceNet) >= 0)) errors.push('price')
  if (form.fitYearFrom && form.fitYearTo && Number(form.fitYearTo) < Number(form.fitYearFrom)) errors.push('years')
  if (form.items.length === 0) errors.push('items')
  if (form.items.some((item) => item.type !== 'TEXT' && !(num(item.quantity) > 0))) errors.push('quantity')
  if (form.items.some((item) => item.type === 'TEXT' && !item.description.trim())) errors.push('ref')
  if (form.items.some((item) => item.type !== 'TEXT' && !item.ref.trim())) errors.push('ref')
  return errors
}

const orNull = (value: string): string | null => (value.trim() ? value.trim() : null)

export function buildPackageVersionPayload(form: PackageVersionForm): LaborPackageVersionPayload {
  return {
    validFrom: form.validFrom,
    validTo: orNull(form.validTo),
    fixedPriceNet: form.fixedPriceNet.trim() ? num(form.fixedPriceNet) : null,
    fitMake: orNull(form.fitMake),
    fitModel: orNull(form.fitModel),
    fitYearFrom: form.fitYearFrom ? Number(form.fitYearFrom) : null,
    fitYearTo: form.fitYearTo ? Number(form.fitYearTo) : null,
    items: form.items.map((item) => ({
      type: item.type,
      laborOperationCode: item.type === 'LABOR' ? orNull(item.ref) : null,
      catalogItemSku: item.type === 'PART' ? orNull(item.ref) : null,
      description: orNull(item.description),
      quantity: item.type === 'TEXT' ? 0 : num(item.quantity),
      unitPrice: item.unitPrice.trim() ? num(item.unitPrice) : null,
    })),
  } as LaborPackageVersionPayload
}

/** Latest version first; used to prefill "new version" from the newest one. */
export function latestVersion(pkg: LaborPackage) {
  return [...pkg.versions].sort((a, b) => b.version - a.version)[0]
}

export function versionToForm(version: LaborPackage['versions'][number]): PackageVersionForm {
  return {
    validFrom: version.valid_from,
    validTo: (version.valid_to as string | null) ?? '',
    fixedPriceNet: (version.fixed_price_net as string | null) ?? '',
    fitMake: (version.fit_make as string | null) ?? '',
    fitModel: (version.fit_model as string | null) ?? '',
    fitYearFrom: version.fit_year_from != null ? String(version.fit_year_from) : '',
    fitYearTo: version.fit_year_to != null ? String(version.fit_year_to) : '',
    items: version.items.map((item) => ({
      type: item.type,
      ref: ((item.type === 'LABOR' ? item.labor_operation_code : item.catalog_item_sku) as string | null) ?? '',
      description: (item.description as string | null) ?? '',
      quantity: item.quantity,
      unitPrice: (item.unit_price as string | null) ?? '',
      masterPrice: '',
    })),
  }
}

/** Own price, else the picked master price; null when neither is known. */
function effectiveUnitPrice(item: PackageItemForm): number | null {
  const raw = item.unitPrice.trim() || item.masterPrice.trim()
  const value = raw ? num(raw) : NaN
  return Number.isFinite(value) ? value : null
}

/** Line sum of all positions with a known price (own or master price). */
export function packageItemsTotal(form: PackageVersionForm): number {
  return form.items.reduce((sum, item) => {
    const unit = item.type === 'TEXT' ? null : effectiveUnitPrice(item)
    const billed = item.masterPriceIsFixed && !item.unitPrice.trim() ? 1 : num(item.quantity)
    return unit === null ? sum : sum + billed * unit
  }, 0)
}

/** Positions whose price only comes from master data that the form does not know. */
export function packageUnknownPriceCount(form: PackageVersionForm): number {
  return form.items.filter((item) => item.type !== 'TEXT' && effectiveUnitPrice(item) === null).length
}

/** The package price: the fixed price when set, otherwise the item sum. */
export function packagePrice(form: PackageVersionForm): number {
  const fixed = num(form.fixedPriceNet)
  return form.fixedPriceNet.trim() && Number.isFinite(fixed) ? fixed : packageItemsTotal(form)
}

type PackageVersion = LaborPackage['versions'][number]

/** A version is current when it started and has not ended on `today` (ISO date). */
const isVersionCurrent = (version: PackageVersion, today: string): boolean =>
  version.valid_from <= today && (!version.valid_to || (version.valid_to as unknown as string) >= today)

/** The version valid today (newest first), else the latest one. */
export function listedVersion(pkg: LaborPackage, today: string): PackageVersion | undefined {
  const sorted = [...pkg.versions].sort((a, b) => b.version - a.version)
  return sorted.find((version) => isVersionCurrent(version, today)) ?? sorted[0]
}

/** Active package with a version valid today. */
export function isPackageCurrentlyValid(pkg: LaborPackage, today: string): boolean {
  return pkg.is_active && pkg.versions.some((version) => isVersionCurrent(version, today))
}

/** Brand restriction of the listed version, falling back to the package brand. */
export function packageBrand(pkg: LaborPackage, version: PackageVersion | undefined): string | null {
  return ((version?.fit_make ?? pkg.make_brand_name) as unknown as string | null) || null
}

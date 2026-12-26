import { useTranslation } from 'react-i18next'

import { useBrands } from '@/api/brands'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'

const NONE = '__none__'

type BrandOption = { id: number; name: string }

/**
 * Brand of every row of a price list without a brand column. The supplier's brands are offered,
 * or every parts brand when the supplier has none. Required when the supplier delivers several.
 */
export function DataImportFileBrand(props: {
  shown: boolean
  supplierBrands: BrandOption[]
  value: number | undefined
  onChange: (brandId: number | undefined) => void
}) {
  return props.shown ? <FileBrandSelect {...props} /> : null
}

function FileBrandSelect({
  supplierBrands,
  value,
  onChange,
}: {
  supplierBrands: BrandOption[]
  value: number | undefined
  onChange: (brandId: number | undefined) => void
}) {
  const required = supplierBrands.length > 1
  const { t } = useTranslation('settings')
  const allBrands = useBrands(
    { isPartManufacturer: true },
    { enabled: supplierBrands.length === 0 },
  )
  const brands: BrandOption[] = supplierBrands.length > 0 ? supplierBrands : (allBrands.data ?? [])

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Label
        htmlFor="import-file-brand"
        className={required ? REQUIRED_LABEL_CLASS : 'font-normal'}
      >
        {t('dataImport.mapping.options.fileBrand')}
      </Label>
      <Select
        value={value === undefined ? NONE : String(value)}
        onValueChange={(next) => onChange(next === NONE ? undefined : Number(next))}
      >
        <SelectTrigger id="import-file-brand" className="min-h-11 w-56" aria-required={required}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{t('dataImport.mapping.options.fileBrandNone')}</SelectItem>
          {brands.map((brand) => (
            <SelectItem key={brand.id} value={String(brand.id)}>
              {brand.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

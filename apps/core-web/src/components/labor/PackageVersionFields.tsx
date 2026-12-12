import { useTranslation } from 'react-i18next'

import {
  emptyPackageItem,
  packageItemsTotal,
  packagePrice,
  packageUnknownPriceCount,
  type PackageItemForm,
  type PackageVersionForm,
} from '@/components/settings/labor-package-model'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatCurrency } from '@/lib/utils'
import { PACKAGE_ITEM_GRID, PackageItemRow } from './PackageItemRow'

function Field({ id, label, ...props }: { id: string; label: string } & React.ComponentProps<typeof Input>) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} className="min-h-11" {...props} />
    </div>
  )
}

/** Validity, fixed price, fitment and item rows of one package version. */
export function PackageVersionFields({
  form,
  itemErrors,
  onChange,
}: {
  form: PackageVersionForm
  itemErrors?: Record<number, string>
  onChange: (form: PackageVersionForm) => void
}) {
  const { t } = useTranslation('settings')
  const set = (patch: Partial<PackageVersionForm>) => onChange({ ...form, ...patch })
  const setItem = (index: number, patch: Partial<PackageItemForm>) =>
    set({ items: form.items.map((item, i) => (i === index ? { ...item, ...patch } : item)) })

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="pv-from">{t('labor.packages.validFrom')}</Label>
          <DateField id="pv-from" className="min-h-11" value={form.validFrom} onChange={(validFrom) => set({ validFrom })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="pv-to">{t('labor.packages.validTo')}</Label>
          <DateField id="pv-to" className="min-h-11" value={form.validTo} onChange={(validTo) => set({ validTo })} />
        </div>
        <Field id="pv-price" inputMode="decimal" label={t('labor.packages.fixedPrice')} value={form.fixedPriceNet} onChange={(e) => set({ fixedPriceNet: e.target.value })} />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Field id="pv-make" label={t('labor.packages.fitMake')} value={form.fitMake} onChange={(e) => set({ fitMake: e.target.value })} />
        <Field id="pv-model" label={t('labor.packages.fitModel')} value={form.fitModel} onChange={(e) => set({ fitModel: e.target.value })} />
        <Field id="pv-yfrom" inputMode="numeric" label={t('labor.packages.fitYearFrom')} value={form.fitYearFrom} onChange={(e) => set({ fitYearFrom: e.target.value })} />
        <Field id="pv-yto" inputMode="numeric" label={t('labor.packages.fitYearTo')} value={form.fitYearTo} onChange={(e) => set({ fitYearTo: e.target.value })} />
      </div>
      <div className="space-y-2">
        <Label>{t('labor.packages.items')}</Label>
        <div className={`${PACKAGE_ITEM_GRID} hidden px-2 text-xs font-medium text-muted-foreground sm:grid`} data-testid="package-item-headers">
          <span>{t('labor.packages.itemType')}</span>
          <span>{t('labor.packages.itemRef')}</span>
          <span>{t('labor.packages.quantity')}</span>
          <span>{t('labor.packages.unitPrice')}</span>
          <span className="sr-only">{t('labor.packages.removeItem')}</span>
        </div>
        {form.items.map((item, index) => (
          <PackageItemRow
            key={index}
            item={item}
            error={itemErrors?.[index]}
            onChange={(patch) => setItem(index, patch)}
            onRemove={() => set({ items: form.items.filter((_, i) => i !== index) })}
          />
        ))}
        <Button type="button" variant="outline" className="min-h-11" onClick={() => set({ items: [...form.items, emptyPackageItem()] })}>
          {t('labor.packages.addItem')}
        </Button>
        <dl className="space-y-0.5 text-sm" data-testid="package-totals">
          <div className="flex justify-between gap-2">
            <dt>{t('labor.packages.itemsTotal')}</dt>
            <dd>{formatCurrency(packageItemsTotal(form))}</dd>
          </div>
          <div className="flex justify-between gap-2 font-medium">
            <dt>{t('labor.packages.packagePrice')}</dt>
            <dd data-testid="package-price">{formatCurrency(packagePrice(form))}</dd>
          </div>
        </dl>
        {!form.fixedPriceNet.trim() && packageUnknownPriceCount(form) > 0 ? (
          <p className="text-xs text-muted-foreground" data-testid="package-price-from-master">
            {t('labor.packages.priceFromMaster', { count: packageUnknownPriceCount(form) })}
          </p>
        ) : null}
      </div>
    </div>
  )
}

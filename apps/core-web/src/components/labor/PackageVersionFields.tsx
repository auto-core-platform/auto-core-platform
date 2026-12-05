import { useTranslation } from 'react-i18next'

import {
  emptyPackageItem,
  type PackageItemForm,
  type PackageItemType,
  type PackageVersionError,
  type PackageVersionForm,
} from '@/components/settings/labor-package-model'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const TYPES: readonly PackageItemType[] = ['LABOR', 'PART', 'TEXT']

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
  onChange,
  errors,
}: {
  form: PackageVersionForm
  onChange: (form: PackageVersionForm) => void
  errors: PackageVersionError[]
}) {
  const { t } = useTranslation('settings')
  const set = (patch: Partial<PackageVersionForm>) => onChange({ ...form, ...patch })
  const setItem = (index: number, patch: Partial<PackageItemForm>) =>
    set({ items: form.items.map((item, i) => (i === index ? { ...item, ...patch } : item)) })

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field id="pv-from" type="date" label={t('labor.packages.validFrom')} value={form.validFrom} onChange={(e) => set({ validFrom: e.target.value })} />
        <Field id="pv-to" type="date" label={t('labor.packages.validTo')} value={form.validTo} onChange={(e) => set({ validTo: e.target.value })} />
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
        {form.items.map((item, index) => (
          <div key={index} className="grid grid-cols-2 gap-2 rounded-md border p-2 sm:grid-cols-[8rem_1fr_6rem_6rem_auto]">
            <Select value={item.type} onValueChange={(value) => setItem(index, { type: value as PackageItemType })}>
              <SelectTrigger className="min-h-11" aria-label={t('labor.packages.itemType')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TYPES.map((type) => (
                  <SelectItem key={type} value={type}>
                    {t(`labor.packages.types.${type}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              className="min-h-11"
              aria-label={item.type === 'PART' ? t('labor.packages.partSku') : t('labor.packages.operationCode')}
              placeholder={item.type === 'TEXT' ? t('labor.packages.textLabel') : item.type === 'PART' ? t('labor.packages.partSku') : t('labor.packages.operationCode')}
              value={item.type === 'TEXT' ? item.description : item.ref}
              onChange={(e) => setItem(index, item.type === 'TEXT' ? { description: e.target.value } : { ref: e.target.value })}
            />
            <Input className="min-h-11" inputMode="decimal" aria-label={t('labor.packages.quantity')} disabled={item.type === 'TEXT'} value={item.quantity} onChange={(e) => setItem(index, { quantity: e.target.value })} />
            <Input className="min-h-11" inputMode="decimal" aria-label={t('labor.packages.unitPrice')} disabled={item.type === 'TEXT'} value={item.unitPrice} onChange={(e) => setItem(index, { unitPrice: e.target.value })} />
            <Button type="button" variant="outline" className="min-h-11" onClick={() => set({ items: form.items.filter((_, i) => i !== index) })}>
              {t('labor.packages.removeItem')}
            </Button>
          </div>
        ))}
        <Button type="button" variant="outline" className="min-h-11" onClick={() => set({ items: [...form.items, emptyPackageItem()] })}>
          {t('labor.packages.addItem')}
        </Button>
      </div>
      {errors.length > 0 ? (
        <ul className="text-sm text-destructive" role="alert">
          {errors.map((error) => (
            <li key={error}>{t(`labor.packages.errors.${error}`)}</li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

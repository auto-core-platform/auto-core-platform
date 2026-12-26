import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useSaveWarrantyBrandSetting, type WarrantyBrandSetting } from '@/api/warranty-brands'
import { BrandCombobox } from '@/components/BrandCombobox'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'
import {
  AMOUNT_KEYS,
  ANSWER_KEYS,
  configFromDraft,
  draftFromConfig,
  type SettingProblem,
  type WarrantySettingDraft,
} from './warranty-setting-draft'
import { WarrantySettingFields } from './warranty-setting-fields'

const REASON_ID = 'warranty-setting-reason'

type Props = {
  /** Null adds a new brand. */
  setting: WarrantyBrandSetting | null
  onClose: () => void
}

function TextField({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} className="min-h-11" value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  )
}

export function WarrantySettingDialog({ setting, onClose }: Props) {
  const { t } = useTranslation('settings')
  const save = useSaveWarrantyBrandSetting()
  const [brandId, setBrandId] = useState(setting?.brandId)
  const [draft, setDraft] = useState<WarrantySettingDraft>(() => draftFromConfig(setting?.config))
  const result = configFromDraft(draft)
  const reasons: Record<SettingProblem | 'brand', string> = {
    brand: t('finance.warranty.problem.brand'),
    fields: t('finance.warranty.problem.fields'),
    amounts: t('finance.warranty.problem.amounts'),
    answer: t('finance.warranty.problem.answer'),
  }
  const problem = !brandId ? 'brand' : 'problem' in result ? result.problem : undefined
  const reason = problem && reasons[problem]
  const patch = (next: Partial<WarrantySettingDraft>) => setDraft((previous) => ({ ...previous, ...next }))

  const submit = async () => {
    if (!brandId || !('config' in result)) return
    try {
      await save.mutateAsync({ brandId, config: result.config })
      toast.success(t('finance.warranty.saved'))
      onClose()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('finance.warranty.saveFailed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby={undefined} className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{setting ? setting.brandName : t('finance.warranty.add')}</DialogTitle>
        </DialogHeader>
        {!setting && (
          <div className="space-y-1.5">
            <Label>{t('finance.warranty.brand')}</Label>
            <BrandCombobox value={brandId} onChange={setBrandId} />
          </div>
        )}
        <TextField
          id="warranty-setting-dealer"
          label={t('finance.warranty.dealerNumber')}
          value={draft.dealerNumber}
          onChange={(dealerNumber) => patch({ dealerNumber })}
        />
        <Label className="flex min-h-11 items-center gap-3">
          <Checkbox
            checked={draft.invoicePerClaim}
            onCheckedChange={(checked) => patch({ invoicePerClaim: checked === true })}
          />
          {t('finance.warranty.invoicePerClaim')}
        </Label>
        <WarrantySettingFields fields={draft.fields} onChange={(fields) => patch({ fields })} />
        <div className="grid gap-3 sm:grid-cols-3">
          {AMOUNT_KEYS.map((key) => (
            <TextField
              key={`share-${key}`}
              id={`warranty-share-${key}`}
              label={t(`finance.warranty.share.${key}`)}
              value={draft.shares[key]}
              onChange={(value) => patch({ shares: { ...draft.shares, [key]: value } })}
            />
          ))}
          {AMOUNT_KEYS.map((key) => (
            <TextField
              key={`max-${key}`}
              id={`warranty-max-${key}`}
              label={t(`finance.warranty.max.${key}`)}
              value={draft.maxAmounts[key]}
              onChange={(value) => patch({ maxAmounts: { ...draft.maxAmounts, [key]: value } })}
            />
          ))}
        </div>
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">{t('finance.warranty.answerHeading')}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {ANSWER_KEYS.map((key) => (
              <TextField
                key={key}
                id={`warranty-answer-${key}`}
                label={t(`finance.warranty.answer.${key}`)}
                value={draft.answer[key]}
                onChange={(value) => patch({ answer: { ...draft.answer, [key]: value } })}
              />
            ))}
          </div>
        </fieldset>
        <DialogFooter className="flex-col items-stretch gap-1.5 sm:flex-col">
          <Button
            type="button"
            className="min-h-11"
            disabled={Boolean(reason) || save.isPending}
            aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
            onClick={() => void submit()}
          >
            {t('finance.warranty.save')}
          </Button>
          <DisabledReason id={REASON_ID} reason={reason} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

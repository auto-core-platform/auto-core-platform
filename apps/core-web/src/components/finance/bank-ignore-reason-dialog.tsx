import { useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Kbd } from '@/components/ui/kbd'

export const IGNORE_REASON_MAX_LENGTH = 240
const QUICK_REASON_KEYS = ['noInvoice', 'insuranceLeasing', 'privateShareholder', 'refundNeeded', 'reimbursement'] as const

/** Last saved reason of this browser session; prefills the next dialog. */
let lastIgnoreReason = ''

type IgnoreKeyAction = { type: 'pick'; index: number } | { type: 'submit'; preset: string | null }

function isPlainKey(event: KeyboardEvent<HTMLDivElement>): boolean {
  return !(event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey)
}

function presetOfTarget(target: EventTarget): string | null {
  if (!(target instanceof HTMLElement)) return null
  return target.closest<HTMLElement>('[data-quick-reason]')?.dataset.quickReason ?? null
}

/** Enter on Cancel/Save keeps the button's own click; only the input, a quick reason or the wrapper submit. */
function resolveEnter(target: EventTarget): IgnoreKeyAction | null {
  const preset = presetOfTarget(target)
  if (preset === null && target instanceof HTMLButtonElement) return null
  return { type: 'submit', preset }
}

function resolveIgnoreKeyAction(event: KeyboardEvent<HTMLDivElement>, quickCount: number): IgnoreKeyAction | null {
  if (!isPlainKey(event)) return null
  if (event.key === 'Enter') return resolveEnter(event.target)
  const index = Number(event.key) - 1
  const inRange = index >= 0 && index < quickCount
  return inRange && !(event.target instanceof HTMLInputElement) ? { type: 'pick', index } : null
}

function rememberIgnoreReason(reason: string) {
  lastIgnoreReason = reason
}

type IgnoreSubmit = (reason: string, remember: boolean) => void

function RememberCheckbox({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  const { t } = useTranslation('finance')
  return (
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <Checkbox checked={checked} onCheckedChange={(next) => onChange(next === true)} />
      {t('bankReconciliation.ignoreDialog.remember')}
    </label>
  )
}

function IgnoreReasonForm({
  canRemember,
  onSubmit,
  onCancel,
}: {
  canRemember: boolean
  onSubmit: IgnoreSubmit
  onCancel: () => void
}) {
  const { t } = useTranslation(['finance', 'common'])
  const [reason, setReason] = useState(lastIgnoreReason)
  const [remember, setRemember] = useState(false)
  const quickReasons = QUICK_REASON_KEYS.map((key) => t(`finance:bankReconciliation.ignoreDialog.reasons.${key}`))
  const trimmed = reason.trim()

  const submit = (value: string) => {
    const next = value.trim()
    if (!next) return
    rememberIgnoreReason(next)
    onSubmit(next, canRemember && remember)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const action = resolveIgnoreKeyAction(event, quickReasons.length)
    if (!action) return
    event.preventDefault()
    if (action.type === 'pick') setReason(quickReasons[action.index])
    else submit(action.preset ?? reason)
  }

  return (
    <div role="presentation" data-dialog-autofocus tabIndex={-1} className="space-y-3 outline-none" onKeyDown={handleKeyDown}>
      <div className="grid gap-2" role="group" aria-label={t('finance:bankReconciliation.ignoreDialog.quickLabel')}>
        {quickReasons.map((label, index) => (
          <Button
            key={label}
            type="button"
            variant={trimmed === label ? 'default' : 'outline'}
            aria-pressed={trimmed === label}
            data-quick-reason={label}
            className="justify-start gap-2"
            onClick={() => setReason(label)}
          >
            <Kbd>{index + 1}</Kbd>
            {label}
          </Button>
        ))}
      </div>
      <Input
        value={reason}
        maxLength={IGNORE_REASON_MAX_LENGTH}
        aria-label={t('finance:bankReconciliation.ignoreDialog.customLabel')}
        placeholder={t('finance:bankReconciliation.ignoreDialog.customPlaceholder')}
        onChange={(event) => setReason(event.target.value)}
      />
      {canRemember ? <RememberCheckbox checked={remember} onChange={setRemember} /> : null}
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          {t('common:actions.cancel')}
        </Button>
        <Button type="button" disabled={!trimmed} onClick={() => submit(reason)}>
          {t('finance:bankReconciliation.ignoreDialog.confirm')}
        </Button>
      </DialogFooter>
    </div>
  )
}

export function BankIgnoreReasonDialog({
  open,
  canRemember = false,
  onOpenChange,
  onSubmit,
}: {
  open: boolean
  /** Only a line with a known IBAN can get an "always ignore" rule. */
  canRemember?: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: IgnoreSubmit
}) {
  const { t } = useTranslation('finance')
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('bankReconciliation.ignoreDialog.title')}</DialogTitle>
        </DialogHeader>
        <IgnoreReasonForm canRemember={canRemember} onSubmit={onSubmit} onCancel={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

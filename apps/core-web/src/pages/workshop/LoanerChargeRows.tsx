import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  LOANER_ADDABLE_CHARGE_KINDS,
  LOANER_CHARGE_MAX_ROWS,
  loanerChargeProblem,
  readLoanerNotice,
  type LoanerChargeDraft,
} from './loaner-charges'
import type { LoanerChargeDrafts } from './use-loaner-charge-drafts'

function NoticeField({ draft, charges }: { draft: LoanerChargeDraft; charges: LoanerChargeDrafts }) {
  const { t } = useTranslation('workshop')
  const [failed, setFailed] = useState(false)
  const id = `loaner-charge-notice-${draft.key}`

  async function pick(file: File | undefined) {
    setFailed(false)
    if (!file) return
    try {
      charges.update(draft.key, { attachment: { dataUrl: await readLoanerNotice(file), name: file.name } })
    } catch {
      charges.update(draft.key, { attachment: undefined })
      setFailed(true)
    }
  }

  return (
    <div className='space-y-1'>
      <Label htmlFor={id}>{t('loaner.charges.notice')}</Label>
      <Input
        id={id}
        type='file'
        accept='image/*,application/pdf'
        aria-required
        className='h-11'
        onChange={(event) => void pick(event.target.files?.[0])}
      />
      {failed ? (
        <p role='alert' className='text-sm text-destructive'>
          {t('loaner.charges.noticeFailed')}
        </p>
      ) : null}
    </div>
  )
}

function ChargeRow({ draft, charges }: { draft: LoanerChargeDraft; charges: LoanerChargeDrafts }) {
  const { t } = useTranslation('workshop')
  const problem = loanerChargeProblem(draft, charges.blockedKinds)
  // The missing account is said at once: no amount would help.
  const shown = problem === 'account' || charges.flagged ? problem : null
  const label = t(`loaner.charges.kinds.${draft.kind}`)
  const id = `loaner-charge-${draft.key}`

  return (
    <li className='space-y-2 rounded-md border border-border p-2' data-testid='loaner-charge-row'>
      <div className='flex items-end gap-2'>
        <div className='min-w-0 flex-1 space-y-1'>
          <Label htmlFor={id}>{label}</Label>
          <Input
            id={id}
            inputMode='decimal'
            className='h-11'
            placeholder={t('loaner.charges.amountPlaceholder')}
            value={draft.amount}
            aria-required
            aria-invalid={shown === 'amount'}
            onChange={(event) => charges.update(draft.key, { amount: event.target.value })}
          />
        </div>
        <Button
          type='button'
          variant='ghost'
          className='h-11 w-11 shrink-0'
          data-action-exempt='ui-state'
          aria-label={t('loaner.charges.remove', { name: label })}
          onClick={() => charges.remove(draft.key)}
        >
          <X className='h-4 w-4' aria-hidden />
        </Button>
      </div>
      {draft.kind === 'FINE' ? <NoticeField draft={draft} charges={charges} /> : null}
      {shown ? (
        <p role='alert' className='text-sm text-destructive'>
          {t(`loaner.charges.problems.${shown}`)}
        </p>
      ) : null}
    </li>
  )
}

/** Further costs, one row each; a button per kind adds one. */
export function LoanerChargeRows({ charges }: { charges: LoanerChargeDrafts }) {
  const { t } = useTranslation('workshop')
  return (
    <div className='space-y-2'>
      {charges.drafts.length > 0 ? (
        <ul className='space-y-2'>
          {charges.drafts.map((draft) => (
            <ChargeRow key={draft.key} draft={draft} charges={charges} />
          ))}
        </ul>
      ) : null}
      {charges.drafts.length < LOANER_CHARGE_MAX_ROWS ? (
        <div className='flex flex-wrap gap-2'>
          {LOANER_ADDABLE_CHARGE_KINDS.map((kind) => (
            <Button
              key={kind}
              type='button'
              variant='outline'
              className='h-11'
              data-action-exempt='ui-state'
              onClick={() => charges.add(kind)}
            >
              + {t(`loaner.charges.kinds.${kind}`)}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

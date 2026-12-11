import { Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { LoanerDamageAddForm } from './LoanerDamageAddForm'
import { LoanerDamageKnownList, type LoanerDamageConfirm } from './LoanerDamageKnownList'
import { LOANER_DAMAGE_MAX_DRAFTS, type LoanerDamageDraft } from './loaner-damage'

type Props = {
  vehicleId: string | null | undefined
  drafts: LoanerDamageDraft[]
  onDraftsChange: (drafts: LoanerDamageDraft[]) => void
  /** Hand-over only: the adviser confirms the known damages. */
  confirm?: LoanerDamageConfirm
  /** Title of the new-damage block. */
  newTitleKey: 'loaner.damage.newAtReturn' | 'loaner.damage.newAtHandover'
}

/** Known damages of the loaner vehicle plus capture of new ones (position on the sketch, note, camera photo). */
export function LoanerDamageSection({ vehicleId, drafts, onDraftsChange, confirm, newTitleKey }: Props) {
  const { t } = useTranslation('workshop')
  return (
    <section className='space-y-3' data-testid='loaner-damage-section'>
      <LoanerDamageKnownList vehicleId={vehicleId} confirm={confirm} />
      <h3 className='pt-1 text-sm font-semibold'>{t(newTitleKey)}</h3>
      <LoanerDamageDraftList drafts={drafts} onChange={onDraftsChange} />
      <LoanerDamageAddForm full={drafts.length >= LOANER_DAMAGE_MAX_DRAFTS} onAdd={(draft) => onDraftsChange([...drafts, draft])} />
    </section>
  )
}

function LoanerDamageDraftList({ drafts, onChange }: { drafts: LoanerDamageDraft[]; onChange: (d: LoanerDamageDraft[]) => void }) {
  const { t } = useTranslation('workshop')
  if (drafts.length === 0) return null
  return (
    <ul className='space-y-2' data-testid='loaner-damage-drafts'>
      {drafts.map((draft) => (
        <li key={draft.key} className='flex items-center gap-3 rounded-md border border-border bg-muted/40 p-2 text-sm'>
          {draft.photoDataUrl ? (
            <img src={draft.photoDataUrl} alt={t('loaner.damage.photoAlt')} className='h-14 w-14 rounded object-cover' />
          ) : null}
          <p className='min-w-0 flex-1 break-words'>
            <span className='font-medium'>{t(`loaner.damage.zone.${draft.zone}`)}</span> · {draft.note}
          </p>
          <button
            type='button'
            className='inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
            aria-label={t('loaner.damage.remove')}
            onClick={() => onChange(drafts.filter((entry) => entry.key !== draft.key))}
          >
            <Trash2 className='h-4 w-4' />
          </button>
        </li>
      ))}
    </ul>
  )
}

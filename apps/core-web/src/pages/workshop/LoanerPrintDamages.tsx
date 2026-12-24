import { useTranslation } from 'react-i18next'
import { useLoanerDamagePhoto, type LoanerBookingDamages, type LoanerDamage } from '@/api/loaner-vehicles'
import { formatDate } from '@/lib/format'

type DamagesQuery = { data?: LoanerBookingDamages; isError: boolean }

function useDamageLabel() {
  const { t } = useTranslation('workshop')
  return (damage: LoanerDamage) => `${t(`loaner.damage.zone.${damage.zone}`)} · ${formatDate(damage.createdAt)}`
}

/** One protocol list. Loading and failure are spelled out: the sheet must never read as "no damage" then. */
function DamageRow({ testId, title, emptyText, rows, isError }: {
  testId: string
  title: string
  emptyText: string
  rows: LoanerDamage[] | undefined
  isError: boolean
}) {
  const { t } = useTranslation('workshop')
  const label = useDamageLabel()
  let content
  if (isError) {
    content = <p role='alert' className='text-destructive'>{t('loaner.damage.loadFailed')}</p>
  } else if (!rows) {
    content = <p>{t('loaner.damage.loading')}</p>
  } else if (rows.length === 0) {
    content = <p>{emptyText}</p>
  } else {
    content = (
      <ul className='space-y-1'>
        {rows.map((damage) => (
          <li key={damage.id} className='break-words'>
            <span className='font-medium'>{label(damage)}</span>: {damage.note}
          </li>
        ))}
      </ul>
    )
  }
  return (
    <div data-testid={testId}>
      <dt className='text-muted-foreground'>{title}</dt>
      <dd className='mt-1'>{content}</dd>
    </div>
  )
}

export function LoanerPrintKnownDamages({ damages }: { damages: DamagesQuery }) {
  const { t } = useTranslation('workshop')
  return (
    <DamageRow
      testId='loaner-print-known-damages'
      title={t('loanerPrint.knownDamages')}
      emptyText={t('loanerPrint.noKnownDamages')}
      rows={damages.data?.atHandover}
      isError={damages.isError}
    />
  )
}

/** Empty until the car is back: there is room to write by hand, not a claim of "no new damage". */
export function LoanerPrintReturnDamages({ damages, returned }: { damages: DamagesQuery; returned: boolean }) {
  const { t } = useTranslation('workshop')
  return (
    <DamageRow
      testId='loaner-print-new-damages'
      title={t('loanerPrint.newAtReturn')}
      emptyText={returned ? t('loanerPrint.noNewDamages') : t('loanerPrint.emDash')}
      rows={damages.data?.newAtReturn}
      isError={damages.isError}
    />
  )
}

function DamagePhoto({ damage }: { damage: LoanerDamage }) {
  const { t } = useTranslation('workshop')
  const label = useDamageLabel()
  const { data, isError } = useLoanerDamagePhoto(damage.loanerVehicleId, damage.id, true)
  const caption = `${label(damage)}: ${damage.note}`
  return (
    <figure className='w-40 break-inside-avoid space-y-1'>
      {data ? (
        <img src={data.photoDataUrl} alt={caption} className='h-28 w-40 rounded border border-border object-contain' />
      ) : (
        <p role={isError ? 'alert' : undefined} className='text-sm text-muted-foreground'>
          {isError ? t('loaner.damage.photoLoadFailed') : t('loanerPrint.photoLoading')}
        </p>
      )}
      <figcaption className='break-words text-xs'>{caption}</figcaption>
    </figure>
  )
}

/** Appendix with small photos of the listed damages. */
export function LoanerPrintDamagePhotos({ damages }: { damages: DamagesQuery }) {
  const { t } = useTranslation('workshop')
  const { atHandover = [], newAtReturn = [] } = damages.data ?? {}
  const photos = [...atHandover, ...newAtReturn].filter((damage) => damage.hasPhoto)
  if (photos.length === 0) return null
  return (
    <section className='space-y-2' data-testid='loaner-print-damage-photos'>
      <h2 className='text-lg font-medium'>{t('loanerPrint.photos')}</h2>
      <div className='flex flex-wrap gap-4'>
        {photos.map((damage) => (
          <DamagePhoto key={damage.id} damage={damage} />
        ))}
      </div>
    </section>
  )
}

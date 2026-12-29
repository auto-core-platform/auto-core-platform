import { useTranslation } from 'react-i18next'
import { getStagedQuantity, type WorkshopPickDrawerLine } from '@/features/workshop/pick-quantities'

type BoxQuantityProps = {
  line: WorkshopPickDrawerLine
  format: (value: number) => string
}

/** "Bereitgelegt" counts only what is in the box; issued pieces show as "Entnommen" (AUT-4112). */
export function PickLineBoxQuantity({ line, format }: BoxQuantityProps) {
  const { t } = useTranslation('workshop')
  return (
    <>
      {format(getStagedQuantity(line))}
      {line.consumedQuantity > 0 ? (
        <div className='text-xs text-muted-foreground' data-testid='pick-line-consumed'>
          {t('pick.drawer.consumed')}: {format(line.consumedQuantity)}
        </div>
      ) : null}
    </>
  )
}

/** The same two figures inside the one-line summary of the phone layout. */
export function PickLineBoxSummary({ line, format }: BoxQuantityProps) {
  const { t } = useTranslation('workshop')
  return (
    <>
      {t('pick.drawer.colPicked')}: {format(getStagedQuantity(line))}
      {line.consumedQuantity > 0 ? (
        <span data-testid='pick-line-consumed-phone'>
          {' · '}
          {t('pick.drawer.consumed')}: {format(line.consumedQuantity)}
        </span>
      ) : null}
    </>
  )
}

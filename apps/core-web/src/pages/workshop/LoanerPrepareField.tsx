import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'

type Props = { checked: boolean; onChange: (checked: boolean) => void }

/** Per-vehicle switch: after a return the car waits in preparation until it is set ready. */
export function LoanerPrepareField({ checked, onChange }: Props) {
  const { t } = useTranslation('workshop')
  return (
    <div className='flex min-h-11 items-center gap-3'>
      <Checkbox id='loaner-edit-prepare' checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      <Label htmlFor='loaner-edit-prepare'>{t('loaner.manage.prepareAfterReturn')}</Label>
    </div>
  )
}

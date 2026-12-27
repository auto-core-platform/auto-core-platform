import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'
import type { VehiclePartyResponse } from '@/api/vehicles'
import { formatHandOverParty } from './hand-over-parties'

type HandOverPartiesProps = {
  parties: VehiclePartyResponse[]
  keepIds: readonly string[]
  onKeepChange: (keepIds: string[]) => void
}

/** Lists what ends with the handover; each party can be kept. Ending is the default. */
export function HandOverParties({ parties, keepIds, onKeepChange }: HandOverPartiesProps) {
  const { t } = useTranslation('vehicles')
  if (parties.length === 0) return null
  return (
    <fieldset className='rounded-md border border-border p-3 text-sm' data-testid='handover-parties'>
      <legend className='px-1 font-medium'>{t('handOver.title')}</legend>
      <ul>
        {parties.map((party) => {
          const label = formatHandOverParty(party)
          return (
            <li key={party.id} className='flex min-h-11 items-center justify-between gap-3'>
              <span className='min-w-0 break-words'>{label}</span>
              <label className='flex min-h-11 min-w-11 shrink-0 items-center gap-2'>
                <Checkbox
                  aria-label={t('handOver.keepAria', { name: label })}
                  checked={keepIds.includes(party.id)}
                  onCheckedChange={(checked) =>
                    onKeepChange(checked === true ? [...keepIds, party.id] : keepIds.filter((id) => id !== party.id))
                  }
                />
                {t('handOver.keep')}
              </label>
            </li>
          )
        })}
      </ul>
    </fieldset>
  )
}

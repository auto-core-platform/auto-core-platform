import { useTranslation } from 'react-i18next'
import { PickerlFirstRegistrationMissing } from './PickerlFirstRegistrationMissing'
import { pickerlSuggestionReason, type PickerlNextSuggestion } from './pickerl-suggestion'

type PickerlSuggestionNotesProps = {
  vehicleId: string
  firstRegistrationMissing: boolean
  applied: PickerlNextSuggestion | null
}

/** Reason for the prefilled due month, or the hint that the first registration is missing. */
export function PickerlSuggestionNotes({ vehicleId, firstRegistrationMissing, applied }: PickerlSuggestionNotesProps) {
  const { t } = useTranslation(['vehicles', 'common'])
  if (firstRegistrationMissing) {
    return <PickerlFirstRegistrationMissing vehicleId={vehicleId} />
  }
  if (!applied) {
    return null
  }
  return (
    <p className='text-sm text-muted-foreground' data-testid='pickerl-suggestion-reason'>
      {pickerlSuggestionReason(t, applied)}
    </p>
  )
}

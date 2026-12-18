import { useTranslation } from 'react-i18next'

import { isMechanicProfile } from '@/access/access'
import { useAccess } from '@/access/use-access'

/** Dialog title copy; a mechanic only searches their own tasks, so the text names no customers. */
export function usePaletteCopy() {
  const { t } = useTranslation('nav')
  const mechanic = isMechanicProfile(useAccess())

  return {
    placeholder: t(mechanic ? 'globalSearch.placeholderMechanic' : 'globalSearch.placeholder'),
    description: t(mechanic ? 'globalSearch.descriptionMechanic' : 'globalSearch.description'),
    inputLabel: t(mechanic ? 'globalSearch.inputLabelMechanic' : 'globalSearch.inputLabel'),
  }
}

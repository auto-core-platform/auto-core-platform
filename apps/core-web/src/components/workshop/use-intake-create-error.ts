import { useEffect, useState } from 'react'

import type { IntakeCreateError } from './intake-create-error'

/** The refused-create reason of the intake dialog; a refused fuel level takes the focus to its field, never to the page body. */
export function useIntakeCreateError() {
  const [createError, setCreateError] = useState<IntakeCreateError | null>(null)
  useEffect(() => {
    if (!createError?.fuelLevel) return
    document.getElementById('order-intake-fuel')?.focus({ preventScroll: true })
    // The reason sits under the field: centre it, so it is not hidden behind the sticky footer on a phone.
    document.getElementById('order-intake-fuel-error')?.scrollIntoView?.({ block: 'center' })
  }, [createError])
  return {
    createError,
    /** The reason shown at the fuel field, when the server named it. */
    fuelError: createError?.fuelLevel ? createError.text : undefined,
    clearCreateError: () => setCreateError(null),
    /** Clears the fuel reason when the user edits the field it belongs to. */
    clearFuelError: () => setCreateError((current) => (current?.fuelLevel ? null : current)),
    showCreateError: setCreateError,
  }
}

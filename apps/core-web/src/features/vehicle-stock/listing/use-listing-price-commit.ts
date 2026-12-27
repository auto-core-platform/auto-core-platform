import * as React from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { listingPriceCheckQuery, type VehicleListingPriceWarning } from '@/api/vehicle-listing'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { parseListingGrossPrice } from './listing-price'

type Options = {
  vehicleId: string
  /** The price of the draft. */
  value: string
  /** The price the server has, which a new one is compared with. */
  savedPrice: unknown
  onCommit: (price: string) => void
}

/**
 * The price is taken over when the field is left, not while it is typed: a large change or a price below the
 * floor asks first (AUT-3594).
 */
export function useListingPriceCommit({ vehicleId, value, savedPrice, onCommit }: Options) {
  const { t } = useTranslation('vehicleStock')
  const queryClient = useQueryClient()
  const [text, setText] = React.useState<string | null>(null)
  const [asked, setAsked] = React.useState<{ price: string; warnings: VehicleListingPriceWarning[] } | null>(null)
  const parsed = parseListingGrossPrice(text ?? value)
  const pending = text !== null && (!parsed.valid || parsed.value !== parseListingGrossPrice(value).value)
  /** What was typed last; a check that answers late is compared with it. */
  const latestText = React.useRef<string | null>(null)

  // Asked ahead while typing, so leaving the field usually takes the price over at once.
  const typed = useDebouncedValue(pending && parsed.valid ? parsed.value : null, 300)
  useQuery({
    ...listingPriceCheckQuery(vehicleId, savedPrice, typed ?? 0),
    enabled: typed !== null && typed > 0,
  })

  const accept = (price: string) => {
    onCommit(price)
    setText(null)
    setAsked(null)
  }

  const revert = () => {
    setText(null)
    setAsked(null)
  }

  const decide = (price: string, warnings: VehicleListingPriceWarning[]) => {
    if (warnings.length === 0) accept(price)
    else setAsked({ price, warnings })
  }

  const commit = () => {
    if (text === null || !parsed.valid || asked) return
    if (!pending) return revert()
    if (parsed.value === null || parsed.value === 0) return accept(text)
    const query = listingPriceCheckQuery(vehicleId, savedPrice, parsed.value)
    const known = queryClient.getQueryData<VehicleListingPriceWarning[]>(query.queryKey)
    if (known) return decide(text, known)
    void queryClient
      .fetchQuery(query)
      .then((warnings) => {
        // Typed on while the check ran: that input is checked when the field is left again.
        if (latestText.current === text) decide(text, warnings)
      })
      .catch(() => toast.error(t('listing.price.checkFailed')))
  }

  return {
    text: text ?? value,
    setText: (next: string) => {
      latestText.current = next
      setText(next)
    },
    valid: parsed.valid,
    pending,
    asked,
    commit,
    confirm: () => asked && accept(asked.price),
    revert,
  }
}

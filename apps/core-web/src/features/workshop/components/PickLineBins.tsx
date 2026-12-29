import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronsUpDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { formatQuantity } from '@/lib/format/display'
import { formatPickLocation } from '@/features/workshop/pick-availability'
import { findChosenBin, getPlannedQuantity, splitPickBins } from '@/features/workshop/pick-bins'
import { parsePickQuantity } from '@/features/workshop/pick-units'
import type { WorkshopPickAvailabilityBin } from '@/api/workshop'

export interface PickBinChoice {
  chosenId: string | undefined
  /** The entered quantity of the line, as typed. */
  rawQuantity: string
  unit: string | null | undefined
  disabled: boolean
  /** Empty string goes back to the suggestion. */
  onChoose: (binId: string) => void
}

/** Chosen source bin per line id; a local draft of the drawer. */
export function usePickBinChoices() {
  const [chosen, setChosen] = useState<Record<string, string>>({})
  const choose = (lineId: string, binId: string) => setChosen((previous) => ({ ...previous, [lineId]: binId }))
  return { chosen, choose }
}

/** "Fach 03: 1" per bin the quantity comes from; a tap offers the other bins with stock (AUT-4086). */
export function PickLineBins({ bins, choice }: { bins: WorkshopPickAvailabilityBin[]; choice: PickBinChoice }) {
  const { t } = useTranslation('workshop')
  const quantity = parsePickQuantity(choice.rawQuantity, choice.unit) || getPlannedQuantity(bins)
  const chosen = findChosenBin(bins, choice.chosenId)
  const shares = splitPickBins(bins, quantity, chosen?.id)
  const lines = (shares.length > 0 ? shares : [{ bin: bins[0], quantity: 0 }]).map((share) => (
    <span key={share.bin.id} className='block' data-testid='pick-line-bin'>
      {formatPickLocation(share.bin)}: {formatQuantity(share.quantity)}
    </span>
  ))
  if (bins.length === 1) {
    return (
      <div className='text-muted-foreground tabular-nums' data-testid='pick-line-location'>
        {lines}
      </div>
    )
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type='button'
          variant='outline'
          size='sm'
          className='h-auto min-h-11 max-w-full justify-between gap-2 whitespace-normal py-1 text-left text-xs sm:min-h-8'
          disabled={choice.disabled}
          data-testid='pick-line-location'
        >
          <span className='tabular-nums'>
            <span className='sr-only'>{t('pick.drawer.chooseBin')}: </span>
            {lines}
          </span>
          <ChevronsUpDown className='h-4 w-4 shrink-0 opacity-50' />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='start'>
        <DropdownMenuRadioGroup value={chosen?.id ?? ''} onValueChange={choice.onChoose}>
          <DropdownMenuRadioItem value='' className='max-md:min-h-11'>
            {t('pick.drawer.binSuggested')}
          </DropdownMenuRadioItem>
          {bins.map((bin) => (
            <DropdownMenuRadioItem key={bin.id} value={bin.id} className='max-md:min-h-11'>
              {t('pick.drawer.binOption', { bin: formatPickLocation(bin), qty: formatQuantity(bin.available) })}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

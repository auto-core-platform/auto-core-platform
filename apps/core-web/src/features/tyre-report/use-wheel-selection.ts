import { useRef } from 'react'
import { useFieldArray, type UseFormReturn } from 'react-hook-form'
import type { components } from '@/api/generated/openapi'
import { SPARE_INDEX, type TyreMeasurementValues, type WheelValues } from './tyre-axle-model'
import { newWheel } from './tyre-measurement-payload'
import type { WheelPosition } from './tyre-wheel-layout'

type Measurement = components['schemas']['TyreMeasurementResponseDto']
/** A left-out wheel, with the measurement its details were filled from. */
type Kept = { wheel: WheelValues; filledFrom: Measurement | undefined }

/** Like the prefill sync: a new source replaces details only while no tread was entered. */
function restoreWheel(position: WheelPosition, kept: Map<WheelPosition, Kept>, initial: Measurement | undefined): WheelValues {
  const previous = kept.get(position)
  if (!previous) return newWheel(position, initial)
  const { wheel, filledFrom } = previous
  const treadEntered = [...kept.values()].some((entry) => typeof entry.wheel.treadMiddleMm === 'number')
  if (!initial || filledFrom === initial || treadEntered) return wheel
  const { treadInnerMm, treadMiddleMm, treadOuterMm, unevenWear, mediaId } = wheel
  return { ...newWheel(position, initial), treadInnerMm, treadMiddleMm, treadOuterMm, unevenWear, mediaId }
}

type Input = {
  form: UseFormReturn<TyreMeasurementValues>
  initial: Measurement | undefined
  /** True when the number of wheels is chosen; otherwise only the spare can be added. */
  choosesCount: boolean
  onChanged: () => void
}

/** Which wheels are measured. A wheel that the count choice leaves out keeps its values until it comes back. */
export function useWheelSelection({ form, initial, choosesCount, onChanged }: Input) {
  const { fields, append, remove, replace } = useFieldArray({ control: form.control, name: 'wheels' })
  const known = useRef(new Map<WheelPosition, Kept>())

  const changeLayout = (positions: WheelPosition[]) => {
    for (const wheel of form.getValues('wheels')) known.current.set(wheel.position, { wheel, filledFrom: initial })
    // Errors sit at list indices: one left on a removed wheel would block saving without being visible.
    form.clearErrors('wheels')
    replace(positions.map((position) => restoreWheel(position, known.current, initial)))
    onChanged()
  }
  const onToggleSpare = (checked: boolean) => {
    if (checked) append(newWheel('SPARE', initial))
    else remove(SPARE_INDEX)
  }

  return {
    positions: fields.map((field) => field.position),
    onToggleSpare,
    onLayout: choosesCount ? changeLayout : undefined,
  }
}

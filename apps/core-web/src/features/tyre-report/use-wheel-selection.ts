import { useRef } from 'react'
import { useFieldArray, type UseFormReturn } from 'react-hook-form'
import type { components } from '@/api/generated/openapi'
import { SPARE_INDEX, type TyreMeasurementValues, type WheelValues } from './tyre-axle-model'
import { newWheel } from './tyre-measurement-payload'
import type { WheelPosition } from './tyre-wheel-layout'

type Input = {
  form: UseFormReturn<TyreMeasurementValues>
  initial: components['schemas']['TyreMeasurementResponseDto'] | undefined
  /** True when the number of wheels is chosen; otherwise only the spare can be added. */
  choosesCount: boolean
  onChanged: () => void
}

/** Which wheels are measured. A wheel that the count choice leaves out keeps its values until it comes back. */
export function useWheelSelection({ form, initial, choosesCount, onChanged }: Input) {
  const { fields, append, remove, replace } = useFieldArray({ control: form.control, name: 'wheels' })
  const known = useRef(new Map<WheelPosition, WheelValues>())

  const changeLayout = (positions: WheelPosition[]) => {
    for (const wheel of form.getValues('wheels')) known.current.set(wheel.position, wheel)
    replace(positions.map((position) => known.current.get(position) ?? newWheel(position, initial)))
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

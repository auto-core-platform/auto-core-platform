import { useRef } from 'react'
import type { UseFieldArrayReplace, UseFormReturn } from 'react-hook-form'
import type { components } from '@/api/generated/openapi'
import type { TyreMeasurementValues, WheelValues } from './tyre-axle-model'
import { newWheel } from './tyre-measurement-payload'
import type { WheelPosition } from './tyre-wheel-layout'

type Input = {
  form: UseFormReturn<TyreMeasurementValues>
  replace: UseFieldArrayReplace<TyreMeasurementValues, 'wheels'>
  initial: components['schemas']['TyreMeasurementResponseDto'] | undefined
  onChanged: () => void
}

/** Changes which wheels are measured. A wheel that is left out keeps its values until it comes back. */
export function useWheelLayoutSwitch({ form, replace, initial, onChanged }: Input) {
  const known = useRef(new Map<WheelPosition, WheelValues>())
  return (positions: WheelPosition[]) => {
    for (const wheel of form.getValues('wheels')) known.current.set(wheel.position, wheel)
    replace(positions.map((position) => known.current.get(position) ?? newWheel(position, initial)))
    onChanged()
  }
}

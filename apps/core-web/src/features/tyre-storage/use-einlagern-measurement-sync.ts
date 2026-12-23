import { useEffect } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import type { components } from '@/api/generated/openapi'
import { DETAIL_FIELDS, type Season, type TyreMeasurementValues } from '@/features/tyre-report/tyre-axle-model'
import { newWheel } from '@/features/tyre-report/tyre-measurement-payload'

type Form = UseFormReturn<TyreMeasurementValues>

/** Brand, model, size, DOT, construction and marking of every wheel from the prefill; tread values stay. */
export function fillWheelDetails(form: Form, prefill: components['schemas']['TyreMeasurementResponseDto'] | undefined) {
  form.getValues('wheels').forEach((wheel, index) => {
    const next = newWheel(wheel.position, prefill)
    for (const field of DETAIL_FIELDS) form.setValue(`wheels.${index}.${field}`, next[field])
  })
}

/**
 * Keeps the measurement form in step with the set: the chosen season is inherited by every wheel, and a prefill that
 * arrives later (vehicle or season chosen after opening) fills brand, model, size and DOT. Tread values are never
 * touched, and nothing is filled once a tread was entered.
 */
export function useEinlagernMeasurementSync(
  form: Form,
  season: Season | '',
  prefill: components['schemas']['TyreMeasurementResponseDto'] | undefined,
) {
  useEffect(() => {
    if (season) form.setValue('season', season)
  }, [form, season])

  useEffect(() => {
    if (!prefill) return
    const wheels = form.getValues('wheels')
    if (wheels.some((wheel) => typeof wheel.treadMiddleMm === 'number')) return
    fillWheelDetails(form, prefill)
  }, [form, prefill])
}

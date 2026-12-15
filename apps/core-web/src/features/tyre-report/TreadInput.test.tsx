import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useForm } from 'react-hook-form'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TreadInput } from './TreadInput'
import { TREAD_LABEL } from './tyre-report.test-helpers'
import type { Season, TyreMeasurementValues } from './tyre-axle-model'
import { getInitialFormValues, toPayload } from './tyre-measurement-payload'

afterEach(cleanup)

function Harness({ season, onSave, initial }: { season: Season; onSave: (payload: unknown) => void; initial?: Partial<TyreMeasurementValues['wheels'][number]> }) {
  const defaults = getInitialFormValues(undefined, season)
  Object.assign(defaults.wheels[0], initial)
  const form = useForm<TyreMeasurementValues>({ defaultValues: defaults })
  return (
    <form noValidate onSubmit={form.handleSubmit((values) => onSave(toPayload({ ...values, wheels: [values.wheels[0]] })))}>
      <TreadInput form={form} index={0} positionLabel="Vorne links" enterKeyHint="done" showHint />
      <button type="submit">save</button>
    </form>
  )
}

const input = () => screen.getByLabelText(`Vorne links ${TREAD_LABEL}`)

describe('TreadInput', () => {
  it('is a text input with a decimal keypad and enter hint, never type=number', () => {
    render(<Harness season="SUMMER" onSave={vi.fn()} />)
    expect(input()).toHaveAttribute('type', 'text')
    expect(input()).toHaveAttribute('inputmode', 'decimal')
    expect(input()).toHaveAttribute('enterkeyhint', 'done')
    expect(screen.getByText(TREAD_LABEL)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Hinweis zur Profiltiefe' })).toBeVisible()
    expect(document.querySelector('input[type="number"]')).toBeNull()
  })

  it('posts 3,5 as treadMiddleMm and warns in text below 4 mm on a winter set', async () => {
    const onSave = vi.fn()
    render(<Harness season="WINTER" onSave={onSave} />)
    fireEvent.change(input(), { target: { value: '3,5' } })
    expect(screen.getByRole('status')).toHaveTextContent('Unter 4 mm: kein Winterreifen')
    expect(screen.getByRole('status')).toHaveClass('text-destructive')
    expect(input()).toHaveAccessibleDescription('Unter 4 mm: kein Winterreifen')
    fireEvent.click(screen.getByRole('button', { name: 'save' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const wheel = onSave.mock.calls[0][0].wheels[0]
    expect(wheel.treadMiddleMm).toBe(3.5)
    expect(wheel).not.toHaveProperty('treadInnerMm')
  })

  it('accepts dot and comma as the decimal separator', async () => {
    const onSave = vi.fn()
    render(<Harness season="SUMMER" onSave={onSave} />)
    fireEvent.change(input(), { target: { value: '7.5' } })
    fireEvent.click(screen.getByRole('button', { name: 'save' }))
    await waitFor(() => expect(onSave.mock.calls[0][0].wheels[0].treadMiddleMm).toBe(7.5))
  })

  it('shows no winter warning on a summer set but the legal minimum and the soft upper limit', () => {
    render(<Harness season="SUMMER" onSave={vi.fn()} />)
    fireEvent.change(input(), { target: { value: '3,5' } })
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    fireEvent.change(input(), { target: { value: '1,2' } })
    expect(screen.getByRole('status')).toHaveTextContent('Unter 1,6 mm: gesetzliches Minimum')
    fireEvent.change(input(), { target: { value: '12,5' } })
    expect(screen.getByRole('status')).toHaveTextContent('Über 12 mm: bitte prüfen')
    expect(screen.getByRole('status')).toHaveClass('text-warning')
  })

  it('rejects values above the hard limit of 20 mm', async () => {
    const onSave = vi.fn()
    render(<Harness season="SUMMER" onSave={onSave} />)
    fireEvent.change(input(), { target: { value: '20,5' } })
    fireEvent.click(screen.getByRole('button', { name: 'save' }))
    await screen.findByText('Profiltiefe max. 20 mm')
    expect(input()).toHaveAttribute('aria-invalid', 'true')
    expect(onSave).not.toHaveBeenCalled()
  })

  it('expands to three points keeping the value in Mitte and warns by the lowest point', async () => {
    const onSave = vi.fn()
    render(<Harness season="WINTER" onSave={onSave} />)
    fireEvent.change(input(), { target: { value: '6' } })
    fireEvent.click(screen.getByRole('button', { name: '3 Punkte' }))
    expect(screen.getByLabelText('Vorne links Mitte')).toHaveValue('6')
    fireEvent.change(screen.getByLabelText('Vorne links Innen'), { target: { value: '5' } })
    fireEvent.change(screen.getByLabelText('Vorne links Außen'), { target: { value: '3,8' } })
    expect(screen.getByRole('status')).toHaveTextContent('Unter 4 mm: kein Winterreifen')
    fireEvent.click(screen.getByRole('button', { name: 'save' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0][0].wheels[0]).toMatchObject({ treadInnerMm: 5, treadMiddleMm: 6, treadOuterMm: 3.8 })
  })

  it('collapses back to the lowest of the entered points', () => {
    render(<Harness season="SUMMER" onSave={vi.fn()} initial={{ treadInnerMm: 5, treadMiddleMm: 6, treadOuterMm: 3.2 }} />)
    expect(screen.getByLabelText('Vorne links Außen')).toHaveValue('3.2')
    fireEvent.click(screen.getByRole('button', { name: '1 Wert' }))
    expect(input()).toHaveValue('3.2')
    expect(screen.queryByLabelText('Vorne links Innen')).not.toBeInTheDocument()
  })

  it('requires inner and outer together', async () => {
    const onSave = vi.fn()
    render(<Harness season="SUMMER" onSave={onSave} />)
    fireEvent.change(input(), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: '3 Punkte' }))
    fireEvent.change(screen.getByLabelText('Vorne links Innen'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'save' }))
    await waitFor(() => expect(screen.getByLabelText('Vorne links Außen')).toHaveAttribute('aria-invalid', 'true'))
    expect(onSave).not.toHaveBeenCalled()
  })

  it('marks the tread as required and names empty and not-a-number differently, never the vague text', async () => {
    render(<Harness season="SUMMER" onSave={vi.fn()} />)
    expect(input()).toHaveAttribute('aria-required', 'true')
    expect(screen.getByText(TREAD_LABEL)).toHaveClass("after:content-['*']")
    fireEvent.click(screen.getByRole('button', { name: 'save' }))
    expect(await screen.findByText('Profiltiefe angeben')).toBeVisible()
    fireEvent.change(input(), { target: { value: 'abc' } })
    fireEvent.click(screen.getByRole('button', { name: 'save' }))
    expect(await screen.findByText('Zahl eingeben, z. B. 6,5')).toBeVisible()
    expect(screen.queryByText('Bitte prüfen Sie diesen Wert.')).toBeNull()
  })
})

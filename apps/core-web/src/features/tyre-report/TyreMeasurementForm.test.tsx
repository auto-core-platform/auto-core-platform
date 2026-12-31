import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { changeUiLanguage } from '@/lib/i18n'
import { TyreMeasurementForm } from './TyreMeasurementForm'
import { TREAD_LABEL, fillTreads, selectSeason } from './tyre-report.test-helpers'
import { measurement } from './tyre-report.test-fixtures'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const SAVE = { name: 'Messung speichern' }
const changeField = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe('TyreMeasurementForm state', () => {
  it('reports edits and pending submission, clearing dirty state only after a successful save', async () => {
    let resolveSave!: () => void
    const onSave = () => new Promise<void>((resolve) => { resolveSave = resolve })
    const onStateChange = vi.fn()
    render(<TyreMeasurementForm season="SUMMER" onSave={onSave} onStateChange={onStateChange} />)
    expect(onStateChange).toHaveBeenLastCalledWith({ isDirty: false, isSubmitting: false })
    fillTreads()
    await waitFor(() => expect(onStateChange).toHaveBeenLastCalledWith({ isDirty: true, isSubmitting: false }))
    fireEvent.click(screen.getByRole('button', SAVE))
    await waitFor(() => expect(onStateChange).toHaveBeenLastCalledWith({ isDirty: true, isSubmitting: true }))
    resolveSave()
    await waitFor(() => expect(onStateChange).toHaveBeenLastCalledWith({ isDirty: false, isSubmitting: false }))
  })

  it('discards edits only after confirmation without posting a measurement', async () => {
    const onSave = vi.fn()
    const onStateChange = vi.fn()
    render(<TyreMeasurementForm season="SUMMER" onSave={onSave} onStateChange={onStateChange} />)
    fillTreads()
    fireEvent.click(screen.getByRole('button', { name: 'Messung verwerfen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
    expect(screen.getByLabelText(`Vorne links ${TREAD_LABEL}`)).toHaveValue('5,25')
    fireEvent.click(screen.getByRole('button', { name: 'Messung verwerfen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Verwerfen' }))
    await waitFor(() => expect(onStateChange).toHaveBeenLastCalledWith({ isDirty: false, isSubmitting: false }))
    expect(screen.getByLabelText(`Vorne links ${TREAD_LABEL}`)).toHaveValue('')
    expect(onSave).not.toHaveBeenCalled()
  })

  it('allows confirmed discard while a queued photo prevents saving', async () => {
    const onStateChange = vi.fn()
    render(<TyreMeasurementForm season="SUMMER" onSave={vi.fn()} onStateChange={onStateChange}
      onPhoto={vi.fn().mockResolvedValue('pending-photo')} pendingMediaIds={['pending-photo']} />)
    fireEvent.change(screen.getByLabelText('Vorne links Reifenfoto aufnehmen'), { target: { files: [new File(['photo'], 'tyre.png', { type: 'image/png' })] } })
    await screen.findByRole('status')
    expect(screen.getByRole('button', SAVE)).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Messung verwerfen' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Messung verwerfen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Verwerfen' }))
    await waitFor(() => expect(onStateChange).toHaveBeenLastCalledWith({ isDirty: false, isSubmitting: false }))
  })
})

describe('TyreMeasurementForm payload', () => {
  it('AUT-3908: saves without a tyre photo that was removed from the check-in gallery', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const onPhoto = vi.fn().mockResolvedValue('gallery-photo')
    const props = { season: 'SUMMER' as const, onSave, onPhoto, mediaUrls: { 'gallery-photo': 'blob:tyre' } }
    const { rerender } = render(<TyreMeasurementForm {...props} />)
    fillTreads()
    fireEvent.change(screen.getByLabelText('Vorne links Reifenfoto aufnehmen'), { target: { files: [new File(['photo'], 'tyre.png', { type: 'image/png' })] } })
    await screen.findByRole('img')

    rerender(<TyreMeasurementForm {...props} removedMediaIds={['gallery-photo']} />)
    await waitFor(() => expect(screen.queryByRole('img')).not.toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', SAVE))

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(JSON.stringify(onSave.mock.calls[0][0])).not.toContain('gallery-photo')
  })

  it('posts all 4 wheels with the front axle data and the set season when the rear is not abweichend', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<TyreMeasurementForm season="WINTER" onSave={onSave} />)
    changeField('Vorderachse Marke', 'Example')
    changeField('Vorderachse Modell', 'Road')
    changeField('Vorderachse Größe', '205/55 R16')
    changeField('Vorderachse DOT', '1220')
    expect(screen.queryByLabelText('Hinterachse Marke')).not.toBeInTheDocument()
    fillTreads('6,5')
    fireEvent.click(screen.getByRole('button', SAVE))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const wheels = onSave.mock.calls[0][0].wheels as Array<Record<string, unknown>>
    expect(wheels.map((wheel) => wheel.position)).toEqual(['FL', 'FR', 'RL', 'RR'])
    for (const wheel of wheels) {
      expect(wheel).toMatchObject({ brand: 'Example', model: 'Road', size: '205/55 R16', dot: '1220', season: 'WINTER', treadMiddleMm: 6.5 })
      expect(wheel).not.toHaveProperty('treadInnerMm')
      expect(wheel).not.toHaveProperty('treadOuterMm')
      expect(wheel).not.toHaveProperty('unevenWear')
    }
  })

  it('gives the rear its own values when abweichend (staggered sizes)', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<TyreMeasurementForm season="SUMMER" onSave={onSave} />)
    changeField('Vorderachse Größe', '205/55 R16')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Abweichend von vorne' }))
    expect(screen.getByLabelText('Hinterachse Größe')).toHaveValue('205/55 R16')
    changeField('Hinterachse Größe', '225/45 R17')
    changeField('Vorderachse Größe', '215/55 R16')
    fillTreads('6')
    fireEvent.click(screen.getByRole('button', SAVE))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const sizes = (onSave.mock.calls[0][0].wheels as Array<{ size: string }>).map((wheel) => wheel.size)
    expect(sizes).toEqual(['215/55 R16', '215/55 R16', '225/45 R17', '225/45 R17'])
  })

  it('reapplies the front values when the rear stops being abweichend', async () => {
    render(<TyreMeasurementForm season="SUMMER" onSave={vi.fn()} />)
    changeField('Vorderachse Marke', 'Front')
    const differs = screen.getByRole('checkbox', { name: 'Abweichend von vorne' })
    fireEvent.click(differs)
    changeField('Hinterachse Marke', 'Rear')
    fireEvent.click(differs)
    fireEvent.click(differs)
    expect(screen.getByLabelText('Hinterachse Marke')).toHaveValue('Front')
  })

  it('asks for the season once when no set provides it and never defaults to summer', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<TyreMeasurementForm onSave={onSave} />)
    expect(screen.getAllByLabelText('Saison')).toHaveLength(1)
    expect(screen.getByLabelText('Saison')).toHaveValue('')
    fillTreads()
    fireEvent.click(screen.getByRole('button', SAVE))
    await waitFor(() => expect(screen.getByLabelText('Saison')).toHaveAttribute('aria-invalid', 'true'))
    expect(screen.getByText('Saison wählen')).toBeInTheDocument()
    expect(screen.queryByText('Bitte prüfen Sie diesen Wert.')).not.toBeInTheDocument()
    expect(onSave).not.toHaveBeenCalled()
    selectSeason('WINTER')
    fireEvent.click(screen.getByRole('button', SAVE))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      wheels: expect.arrayContaining([expect.objectContaining({ position: 'RR', season: 'WINTER' })]),
    })))
  })

  it('prefills the suggested season, keeps it editable and saves without asking', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<TyreMeasurementForm onSave={onSave} suggestedSeason="WINTER" initial={measurement} />)
    expect(screen.getByLabelText('Saison')).toHaveValue('WINTER')
    fillTreads()
    fireEvent.click(screen.getByRole('button', SAVE))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      wheels: expect.arrayContaining([expect.objectContaining({ season: 'WINTER' })]),
    })))
    selectSeason('ALL_SEASON')
    expect(screen.getByLabelText('Saison')).toHaveValue('ALL_SEASON')
  })

  it('proposes the season of the last measurement but lets the set season win', () => {
    const { unmount } = render(<TyreMeasurementForm onSave={vi.fn()} initial={measurement} />)
    expect(screen.getByLabelText('Saison')).toHaveValue('SUMMER')
    unmount()
    render(<TyreMeasurementForm onSave={vi.fn()} initial={measurement} season="WINTER" />)
    expect(screen.queryByLabelText('Saison')).not.toBeInTheDocument()
  })

  it('sends unevenWear only for wheels where it is checked', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<TyreMeasurementForm season="SUMMER" onSave={onSave} />)
    fillTreads()
    fireEvent.click(screen.getByRole('checkbox', { name: `Vorne rechts Ungleichmäßiger Verschleiß` }))
    fireEvent.click(screen.getByRole('button', SAVE))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const wheels = onSave.mock.calls[0][0].wheels as Array<Record<string, unknown>>
    expect(wheels.map((wheel) => wheel.unevenWear)).toEqual([undefined, true, undefined, undefined])
  })

  it('keeps three points per wheel when entered and posts them', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<TyreMeasurementForm season="SUMMER" onSave={onSave} />)
    fillTreads('5,25')
    fireEvent.click(screen.getAllByRole('button', { name: '3 Punkte' })[0])
    changeField('Vorne links Innen', '6')
    changeField('Vorne links Außen', '4,5')
    fireEvent.click(screen.getByRole('button', SAVE))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0][0].wheels[0]).toMatchObject({ position: 'FL', treadInnerMm: 6, treadMiddleMm: 5.25, treadOuterMm: 4.5 })
  })

  it('supports an optional spare and disables all entry fields in read-only mode', () => {
    const { rerender } = render(<TyreMeasurementForm season="SUMMER" onSave={vi.fn()} />)
    fireEvent.click(screen.getByLabelText('Reserverad erfassen'))
    expect(screen.getByLabelText(`Reserverad ${TREAD_LABEL}`)).toBeVisible()
    rerender(<TyreMeasurementForm season="SUMMER" onSave={vi.fn()} disabled />)
    expect(screen.getByLabelText(`Reserverad ${TREAD_LABEL}`)).toBeDisabled()
    expect(screen.getByRole('button', SAVE)).toBeDisabled()
  })

  it('queues a photo for its wheel and prevents submission while that photo is pending', async () => {
    const onSave = vi.fn()
    const onPhoto = vi.fn().mockResolvedValue('pending-photo')
    const { rerender } = render(<TyreMeasurementForm season="SUMMER" onSave={onSave} onPhoto={onPhoto} pendingMediaIds={['pending-photo']} />)
    fireEvent.change(screen.getByLabelText('Vorne links Reifenfoto aufnehmen'), { target: { files: [new File(['photo'], 'tyre.png', { type: 'image/png' })] } })
    await waitFor(() => expect(screen.getByRole('button', SAVE)).toBeDisabled())
    rerender(<TyreMeasurementForm season="SUMMER" onSave={onSave} onPhoto={onPhoto} pendingMediaIds={[]} />)
    fillTreads()
    fireEvent.click(screen.getByRole('button', SAVE))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ wheels: expect.arrayContaining([expect.objectContaining({ position: 'FL', mediaId: 'pending-photo' })]) })))
  })

  it('shows a visible focus ring around the photo upload label', () => {
    render(<TyreMeasurementForm season="SUMMER" onSave={vi.fn()} onPhoto={vi.fn()} />)
    const input = screen.getByLabelText('Vorne links Reifenfoto aufnehmen')
    input.focus()
    expect(input).toHaveFocus()
    expect(input.closest('label')).toHaveClass('focus-within:ring-1', 'focus-within:ring-ring')
  })
})

describe('TyreMeasurementForm validation', () => {
  it.each(['', '-0,01', '20,01', 'abc'])('rejects an empty or invalid lowest tread %j', async (value) => {
    const onSave = vi.fn()
    const { container } = render(<TyreMeasurementForm season="SUMMER" onSave={onSave} />)
    fillTreads()
    changeField(`Vorne links ${TREAD_LABEL}`, value)
    fireEvent.submit(container.querySelector('form')!)
    await waitFor(() => expect(screen.getByLabelText(`Vorne links ${TREAD_LABEL}`)).toHaveAttribute('aria-invalid', 'true'))
    expect(onSave).not.toHaveBeenCalled()
  })

  it('validates tread depth for 25 and -1 with localized inline messages in German (DE)', async () => {
    const onSave = vi.fn()
    const { container } = render(<TyreMeasurementForm season="SUMMER" onSave={onSave} />)
    expect(container.querySelector('form')).toHaveAttribute('noValidate')
    fillTreads()
    changeField(`Vorne links ${TREAD_LABEL}`, '25')
    changeField(`Vorne rechts ${TREAD_LABEL}`, '-1')
    fireEvent.submit(container.querySelector('form')!)
    await waitFor(() => {
      expect(screen.getByText('Profiltiefe max. 20 mm')).toBeVisible()
      expect(screen.getByText('Profiltiefe min. 0 mm')).toBeVisible()
    })
    expect(onSave).not.toHaveBeenCalled()
  })

  it('validates tread depth for 25 and -1 with localized inline messages in English (EN)', async () => {
    await changeUiLanguage('en')
    const onSave = vi.fn()
    const { container } = render(<TyreMeasurementForm season="SUMMER" onSave={onSave} />)
    for (const position of ['Front left', 'Front right', 'Rear left', 'Rear right']) {
      changeField(`${position} Lowest tread depth (mm)`, '5.25')
    }
    changeField('Front left Lowest tread depth (mm)', '25')
    changeField('Front right Lowest tread depth (mm)', '-1')
    fireEvent.submit(container.querySelector('form')!)
    await waitFor(() => {
      expect(screen.getByText('Tread depth max. 20 mm')).toBeVisible()
      expect(screen.getByText('Tread depth min. 0 mm')).toBeVisible()
    })
    expect(onSave).not.toHaveBeenCalled()
    await changeUiLanguage('de')
  })

  it('never writes NaN to tread inputs on mount or when adding a spare', () => {
    const valueSetter = vi.spyOn(HTMLInputElement.prototype, 'value', 'set')
    const consoleWarn = vi.spyOn(console, 'warn')
    const consoleError = vi.spyOn(console, 'error')
    render(<TyreMeasurementForm season="SUMMER" onSave={vi.fn()} />)
    fireEvent.click(screen.getByLabelText('Reserverad erfassen'))
    for (const wheel of ['Vorne links', 'Vorne rechts', 'Hinten links', 'Hinten rechts', 'Reserverad']) {
      expect(screen.getByLabelText(`${wheel} ${TREAD_LABEL}`)).toHaveValue('')
    }
    expect(valueSetter).not.toHaveBeenCalledWith(NaN)
    expect(consoleWarn).not.toHaveBeenCalled()
    expect(consoleError).not.toHaveBeenCalled()
  })
})

describe('TyreMeasurementForm keyboard', () => {
  it('moves focus FL → FR → RL → RR → Reserve on Enter and never submits', () => {
    const onSave = vi.fn()
    render(<TyreMeasurementForm season="SUMMER" onSave={onSave} />)
    fireEvent.click(screen.getByLabelText('Reserverad erfassen'))
    const order = ['Vorne links', 'Vorne rechts', 'Hinten links', 'Hinten rechts', 'Reserverad']
      .map((wheel) => screen.getByLabelText(`${wheel} ${TREAD_LABEL}`))
    order[0].focus()
    for (const [position, input] of order.entries()) {
      expect(input).toHaveFocus()
      expect(input).toHaveAttribute('enterkeyhint', position === order.length - 1 ? 'done' : 'next')
      expect(fireEvent.keyDown(input, { key: 'Enter' })).toBe(false)
    }
    expect(order[4]).not.toHaveFocus()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('ends on the Hinten rechts field with "done" when there is no spare', () => {
    render(<TyreMeasurementForm season="SUMMER" onSave={vi.fn()} />)
    expect(screen.getByLabelText(`Hinten rechts ${TREAD_LABEL}`)).toHaveAttribute('enterkeyhint', 'done')
    expect(screen.getByLabelText(`Hinten links ${TREAD_LABEL}`)).toHaveAttribute('enterkeyhint', 'next')
  })

  it('moves from a detail field to the next detail field on Enter without submitting', () => {
    const onSave = vi.fn()
    render(<TyreMeasurementForm season="SUMMER" onSave={onSave} />)
    const brand = screen.getByLabelText('Vorderachse Marke')
    brand.focus()
    fireEvent.keyDown(brand, { key: 'Enter' })
    expect(screen.getByLabelText('Vorderachse Modell')).toHaveFocus()
    expect(onSave).not.toHaveBeenCalled()
  })
})

describe('TyreMeasurementForm server errors', () => {
  it('shows the server DOT error on the named wheel without showing raw API text and keeps all values', async () => {
    const onSave = vi.fn().mockRejectedValue({ status: 400, data: {
      code: 'TYRE_DOT_INVALID_WEEK', params: { position: 'FR' }, message: 'Bad Request Exception',
    } })
    render(<TyreMeasurementForm season="SUMMER" onSave={onSave} />)
    changeField('Vorderachse DOT', '5420')
    fillTreads('4,5')
    fireEvent.click(screen.getByRole('button', SAVE))
    await waitFor(() => expect(screen.getByLabelText('Vorderachse DOT')).toHaveAttribute('aria-invalid', 'true'))
    expect(screen.getByText(/Herstellungswoche.*ungültig/)).toBeVisible()
    await waitFor(() => expect(screen.getByLabelText('Vorderachse DOT')).toHaveFocus())
    expect(screen.getByLabelText('Vorderachse DOT')).toHaveValue('5420')
    expect(screen.getByLabelText(`Hinten rechts ${TREAD_LABEL}`)).toHaveValue('4,5')
    expect(screen.queryByText('Bad Request Exception')).not.toBeInTheDocument()
  })

  it('focuses the form error and keeps the values when the save fails without field details', async () => {
    render(<TyreMeasurementForm season="SUMMER" onSave={vi.fn().mockRejectedValue(new Error('offline'))} />)
    fillTreads('4,5')
    fireEvent.click(screen.getByRole('button', SAVE))
    const alert = await screen.findByRole('alert')
    await waitFor(() => expect(alert).toHaveFocus())
    expect(screen.getByLabelText(`Vorne links ${TREAD_LABEL}`)).toHaveValue('4,5')
  })

  it('retains dirty state after a failed save', async () => {
    const onStateChange = vi.fn()
    render(<TyreMeasurementForm season="SUMMER" onSave={vi.fn().mockRejectedValue(new Error('offline'))} onStateChange={onStateChange} />)
    fillTreads()
    fireEvent.click(screen.getByRole('button', SAVE))
    await screen.findByRole('alert')
    await waitFor(() => expect(onStateChange).toHaveBeenLastCalledWith({ isDirty: true, isSubmitting: false }))
  })

  it('maps nested validator paths to the corresponding field and focuses the first one', async () => {
    render(<TyreMeasurementForm season="SUMMER" onSave={vi.fn().mockRejectedValue({ status: 400, data: {
      code: 'HTTP_400', message: ['wheels.2.treadMiddleMm must not be greater than 20', 'wheels.0.dot must be a string'],
    } })} />)
    fillTreads()
    fireEvent.click(screen.getByRole('button', SAVE))
    await waitFor(() => expect(screen.getByLabelText(`Hinten links ${TREAD_LABEL}`)).toHaveAttribute('aria-invalid', 'true'))
    await waitFor(() => expect(screen.getByLabelText('Vorderachse DOT')).toHaveFocus())
    expect(screen.getByLabelText('Vorderachse DOT')).toHaveAccessibleDescription('Bitte prüfen Sie diesen Wert.')
  })

  it('shows a rear-wheel field error on the front axle field while the rear follows it', async () => {
    render(<TyreMeasurementForm season="SUMMER" onSave={vi.fn().mockRejectedValue({ status: 400, data: {
      code: 'HTTP_400', message: ['wheels.3.model must be a string'],
    } })} />)
    fillTreads()
    fireEvent.click(screen.getByRole('button', SAVE))
    await waitFor(() => expect(screen.getByLabelText('Vorderachse Modell')).toHaveAttribute('aria-invalid', 'true'))
  })

  it('shows accessible field errors for the weight class and the season', async () => {
    render(<TyreMeasurementForm onSave={vi.fn().mockRejectedValue({ status: 400, data: {
      code: 'HTTP_400', message: ['weightClass must be a valid enum value', 'wheels.2.season must be a valid enum value'],
    } })} />)
    selectSeason()
    fillTreads()
    fireEvent.click(screen.getByRole('button', SAVE))
    await waitFor(() => {
      for (const label of ['Gewichtsklasse', 'Saison']) {
        const select = screen.getByLabelText(label)
        expect(select).toHaveAttribute('aria-invalid', 'true')
        expect(select).toHaveAccessibleDescription('Bitte prüfen Sie diesen Wert.')
      }
    })
  })

  it.each(['wheels.9.dot', 'wheels.0.mediaId', 'wheels.0.position', 'wheels.0.unknown'])(
    'falls back to a root error for unsupported validator path %s', async (path) => {
      render(<TyreMeasurementForm season="SUMMER" onSave={vi.fn().mockRejectedValue({ status: 400, data: {
        code: 'HTTP_400', message: [`${path} must be valid`],
      } })} />)
      fillTreads()
      fireEvent.click(screen.getByRole('button', SAVE))
      await waitFor(() => expect(screen.getByRole('alert')).toBeVisible())
      expect(screen.queryByText(`${path} must be valid`)).not.toBeInTheDocument()
      expect(screen.getByLabelText('Vorderachse DOT')).toHaveAttribute('aria-invalid', 'false')
    },
  )

  it('maps a spare DOT error by position and focuses it only after saving finishes', async () => {
    let rejectSave!: (error: unknown) => void
    const onSave = () => new Promise((_, reject) => { rejectSave = reject })
    render(<TyreMeasurementForm season="SUMMER" onSave={onSave} />)
    fireEvent.click(screen.getByLabelText('Reserverad erfassen'))
    fillTreads()
    changeField(`Reserverad ${TREAD_LABEL}`, '5,25')
    fireEvent.click(screen.getByRole('button', SAVE))
    await waitFor(() => expect(screen.getByLabelText('Reserverad DOT')).toBeDisabled())
    rejectSave({ response: { status: 400, data: {
      code: 'TYRE_DOT_INVALID_WEEK', params: { position: 'SPARE' },
    } } })
    await waitFor(() => expect(screen.getByLabelText('Reserverad DOT')).toHaveFocus())
    expect(screen.getByLabelText('Reserverad DOT')).toBeEnabled()
    expect(screen.getByLabelText('Reserverad DOT')).toHaveAttribute('aria-invalid', 'true')
  })
})

describe('TyreMeasurementForm retry after a server error', () => {
  it('clears the field error once the value is edited so the corrected measurement saves', async () => {
    const onSave = vi.fn()
      .mockRejectedValueOnce({ status: 400, data: { code: 'TYRE_DOT_INVALID_WEEK', params: { position: 'FL' } } })
      .mockResolvedValueOnce(undefined)
    render(<TyreMeasurementForm season="SUMMER" onSave={onSave} />)
    changeField('Vorderachse DOT', '5420')
    fillTreads()
    fireEvent.click(screen.getByRole('button', SAVE))
    await waitFor(() => expect(screen.getByLabelText('Vorderachse DOT')).toHaveAttribute('aria-invalid', 'true'))
    changeField('Vorderachse DOT', '1220')
    expect(screen.getByLabelText('Vorderachse DOT')).toHaveAttribute('aria-invalid', 'false')
    fireEvent.click(screen.getByRole('button', SAVE))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2))
    expect(onSave.mock.calls[1][0].wheels[0].dot).toBe('1220')
  })
})

describe('TyreMeasurementForm season mismatch (AUT-4181)', () => {
  const record = {
    ...measurement,
    wheels: measurement.wheels.map((wheel) => ({ ...wheel, season: wheel.position === 'RL' ? 'SUMMER' as const : 'WINTER' as const })),
  }
  const seasons = (onSave: ReturnType<typeof vi.fn>) =>
    onSave.mock.calls[0][0].wheels.map((wheel: { season: string }) => wheel.season)

  async function saveAndWaitForQuestion() {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<TyreMeasurementForm season="WINTER" seasonRecord={record} onSave={onSave} />)
    fillTreads()
    fireEvent.click(screen.getByRole('button', SAVE))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Hinten links: Sommerreifen')
    expect(onSave).not.toHaveBeenCalled()
    return onSave
  }

  it('keeps the wheel season on request', async () => {
    const onSave = await saveAndWaitForQuestion()
    fireEvent.click(screen.getByRole('button', { name: 'Rad-Saison behalten' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(seasons(onSave)).toEqual(['WINTER', 'WINTER', 'SUMMER', 'WINTER'])
  })

  it('stores the set season on request', async () => {
    const onSave = await saveAndWaitForQuestion()
    fireEvent.click(screen.getByRole('button', { name: 'Als Winterreifen speichern' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(seasons(onSave)).toEqual(['WINTER', 'WINTER', 'WINTER', 'WINTER'])
  })

  it('saves nothing on cancel', async () => {
    const onSave = await saveAndWaitForQuestion()
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(onSave).not.toHaveBeenCalled()
  })
})

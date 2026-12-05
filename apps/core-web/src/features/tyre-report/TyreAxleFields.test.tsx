import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TyreMeasurementForm } from './TyreMeasurementForm'
import { fillTreads } from './tyre-report.test-helpers'
import { measurement } from './tyre-report.test-fixtures'

afterEach(cleanup)

const SAVE = { name: 'Messung speichern' }
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

function withWheels(overrides: Record<string, Record<string, string>>) {
  return { ...measurement, wheels: measurement.wheels.map((wheel) => ({ ...wheel, ...overrides[wheel.position] })) }
}

describe('TyreAxleFields', () => {
  it('posts only FR with its own DOT after "Rad einzeln" and reopens with it on reload', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const { unmount } = render(<TyreMeasurementForm season="SUMMER" onSave={onSave} />)
    change('Vorderachse DOT', '1220')
    fireEvent.click(screen.getAllByRole('button', { name: 'Rad einzeln' })[0])
    expect(screen.queryByLabelText('Vorderachse DOT')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Vorne rechts DOT')).toHaveValue('1220')
    change('Vorne rechts DOT', '1822')
    fillTreads('6')
    fireEvent.click(screen.getByRole('button', SAVE))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const wheels = onSave.mock.calls[0][0].wheels as Array<{ position: string; dot: string }>
    expect(wheels.map((wheel) => [wheel.position, wheel.dot])).toEqual([['FL', '1220'], ['FR', '1822'], ['RL', '1220'], ['RR', '1220']])
    unmount()

    const saved = withWheels({ FR: { dot: '1822' } })
    render(<TyreMeasurementForm season="SUMMER" onSave={onSave} initial={saved} />)
    expect(screen.getByLabelText('Vorne links DOT')).toHaveValue('1220')
    expect(screen.getByLabelText('Vorne rechts DOT')).toHaveValue('1822')
    expect(screen.getAllByRole('button', { name: 'Rad einzeln' })[0]).toHaveAttribute('aria-pressed', 'true')
  })

  it('stays closed on reload when both wheels of the axle share their values', () => {
    render(<TyreMeasurementForm season="SUMMER" onSave={vi.fn()} initial={measurement} />)
    expect(screen.getByLabelText('Vorderachse DOT')).toHaveValue('1220')
    expect(screen.queryByLabelText('Hinterachse DOT')).not.toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Abweichend von vorne' })).not.toBeChecked()
  })

  it('opens the rear as abweichend on reload for staggered sizes without storing a flag', () => {
    render(<TyreMeasurementForm season="SUMMER" onSave={vi.fn()} initial={withWheels({ RL: { size: '225/45 R17' }, RR: { size: '225/45 R17' } })} />)
    expect(screen.getByRole('checkbox', { name: 'Abweichend von vorne' })).toBeChecked()
    expect(screen.getByLabelText('Hinterachse Größe')).toHaveValue('225/45 R17')
    expect(screen.getByLabelText('Vorderachse Größe')).toHaveValue('205/55 R16')
  })

  it('copies the left wheel to the right one when "Rad einzeln" is switched off', () => {
    render(<TyreMeasurementForm season="SUMMER" onSave={vi.fn()} initial={withWheels({ FR: { dot: '1822' } })} />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Rad einzeln' })[0])
    expect(screen.getByLabelText('Vorderachse DOT')).toHaveValue('1220')
  })

  it('lets the rear follow the left front wheel when the front is edited per wheel', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<TyreMeasurementForm season="SUMMER" onSave={onSave} />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Rad einzeln' })[0])
    change('Vorne links DOT', '0123')
    change('Vorne rechts DOT', '1822')
    fillTreads('6')
    fireEvent.click(screen.getByRole('button', SAVE))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    const dots = (onSave.mock.calls[0][0].wheels as Array<{ dot: string }>).map((wheel) => wheel.dot)
    expect(dots).toEqual(['0123', '1822', '0123', '0123'])
  })

  it('offers one "Rad einzeln" link per axle and the spare has its own fields', () => {
    render(<TyreMeasurementForm season="SUMMER" onSave={vi.fn()} />)
    expect(screen.getAllByRole('button', { name: 'Rad einzeln' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Abweichend von vorne' }))
    expect(screen.getAllByRole('button', { name: 'Rad einzeln' })).toHaveLength(2)
    fireEvent.click(screen.getByLabelText('Reserverad erfassen'))
    expect(screen.getByLabelText('Reserverad DOT')).toBeVisible()
    expect(screen.getAllByRole('button', { name: 'Rad einzeln' })).toHaveLength(2)
  })

  it('keeps one photo slot per wheel', () => {
    render(<TyreMeasurementForm season="SUMMER" onSave={vi.fn()} onPhoto={vi.fn()} />)
    for (const wheel of ['Vorne links', 'Vorne rechts', 'Hinten links', 'Hinten rechts']) {
      expect(screen.getByLabelText(`${wheel} Reifenfoto aufnehmen`)).toBeInTheDocument()
    }
  })
})

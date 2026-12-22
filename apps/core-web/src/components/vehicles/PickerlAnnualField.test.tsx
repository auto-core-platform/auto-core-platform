import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PickerlAnnualField } from './PickerlAnnualField'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const box = () => screen.getByRole('checkbox', { name: 'pickerlAnnual.label' })

describe('PickerlAnnualField (AUT-3664)', () => {
  it('reports the new value and stays disabled while saving', async () => {
    let finish: () => void = () => undefined
    const onChange = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    render(<PickerlAnnualField checked={false} onChange={onChange} />)

    fireEvent.click(box())

    expect(onChange).toHaveBeenCalledWith(true)
    expect(box()).toBeDisabled()
    finish()
    await waitFor(() => expect(box()).toBeEnabled())
  })

  it('keeps the stored value when the save fails', async () => {
    render(<PickerlAnnualField checked onChange={() => Promise.reject(new Error('nope'))} />)

    fireEvent.click(box())

    await waitFor(() => expect(box()).toBeEnabled())
    expect(box()).toBeChecked()
  })
})

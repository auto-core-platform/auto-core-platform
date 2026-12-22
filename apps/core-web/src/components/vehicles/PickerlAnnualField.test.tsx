import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PickerlAnnualField } from './PickerlAnnualField'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const box = () => screen.getByRole('checkbox', { name: 'pickerlAnnual.label' })

describe('PickerlAnnualField (AUT-3664)', () => {
  it('shows the chosen value and stays disabled until the refetched vehicle carries it', async () => {
    const onChange = vi.fn(() => Promise.resolve())
    const { rerender } = render(<PickerlAnnualField checked={false} onChange={onChange} />)

    fireEvent.click(box())

    expect(onChange).toHaveBeenCalledWith(true)
    await waitFor(() => expect(box()).toBeChecked())
    expect(box()).toBeDisabled()
    rerender(<PickerlAnnualField checked onChange={onChange} />)
    expect(box()).toBeEnabled()
    expect(box()).toBeChecked()
  })

  it('keeps the stored value when the save fails', async () => {
    render(<PickerlAnnualField checked onChange={() => Promise.reject(new Error('nope'))} />)

    fireEvent.click(box())

    await waitFor(() => expect(box()).toBeEnabled())
    expect(box()).toBeChecked()
  })
})

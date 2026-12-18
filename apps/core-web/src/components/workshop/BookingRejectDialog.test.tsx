import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { BookingRejectDialog } from './BookingRejectDialog'

const draft = { reason: null, note: '' } as unknown as Parameters<typeof BookingRejectDialog>[0]['draft']

describe('BookingRejectDialog', () => {
  it('marks the required reason and makes it the dialog autofocus target, not the optional note', () => {
    render(
      <BookingRejectDialog open label="W-1" pending={false} draft={draft} onDraft={vi.fn()} onCancel={vi.fn()} onConfirm={vi.fn()} />,
    )
    const reason = screen.getByRole('combobox')
    expect(reason).toHaveAttribute('data-dialog-autofocus')
    expect(reason).toHaveFocus()
    expect(reason).toHaveAttribute('aria-required', 'true')
    expect(document.querySelector('label[for="booking-request-reason"]')?.className).toContain("after:content-['*']")
    expect(document.getElementById('booking-request-note')).not.toHaveAttribute('data-dialog-autofocus')
  })
})

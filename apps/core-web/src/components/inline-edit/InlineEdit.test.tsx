import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, it, expect, vi } from 'vitest'
import { z } from 'zod'
import { InlineEdit } from './InlineEdit'
import { InlineEditCommandPicker } from './InlineEditCommandPicker'
import { expectFieldErrorLinked, expectFieldValid } from '@/test/form-a11y'

describe('InlineEdit', () => {
  afterEach(() => {
    cleanup()
  })

  it('invites to edit an empty value in German, and a caller text wins', () => {
    const { rerender } = render(<InlineEdit value='' onSave={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Zum Bearbeiten klicken' })).toBeInTheDocument()

    rerender(<InlineEdit value='' emptyText='Notiz hinzufügen' onSave={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Notiz hinzufügen' })).toBeInTheDocument()
    expect(screen.queryByText('Click to edit')).not.toBeInTheDocument()
  })

  it('puts the caret behind the value when editing starts', async () => {
    render(<InlineEdit value='12.5' ariaLabel='Length' onSave={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: '12.5' }))
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Length' })

    await waitFor(() => expect(input).toHaveFocus())
    expect([input.selectionStart, input.selectionEnd]).toEqual([4, 4])
  })

  it('keeps a selection made before the caret is placed, so typing replaces the value', async () => {
    render(<InlineEdit value='12.5' ariaLabel='Length' onSave={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: '12.5' }))
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Length' })
    input.focus()
    input.select()
    await new Promise((resolve) => requestAnimationFrame(resolve))

    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 4])
  })

  it('links the validation error to the input it describes', async () => {
    const onSave = vi.fn()
    render(
      <InlineEdit
        value="Brake fluid"
        ariaLabel="Note"
        schema={z.string().min(3, 'Note must have at least 3 characters')}
        onSave={onSave}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Brake fluid' }))
    const input = screen.getByRole('textbox', { name: 'Note' })
    expectFieldValid(input)

    fireEvent.change(input, { target: { value: 'ab' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(await screen.findByRole('alert')).toHaveTextContent('Note must have at least 3 characters')
    expectFieldErrorLinked(input, 'Note must have at least 3 characters')
    expect(onSave).not.toHaveBeenCalled()
  })

  // AUT-2614 R25: the editor unmounts after saving; focus must land on the display, not on body.
  it('returns focus to the display after a saved edit and after Escape', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<InlineEdit value='Alt' ariaLabel='Note' onSave={onSave} />)

    fireEvent.click(screen.getByRole('button', { name: 'Alt' }))
    const input = screen.getByRole('textbox', { name: 'Note' })
    input.focus()
    fireEvent.change(input, { target: { value: 'Neu' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())
    // Focus returns in an effect that can run after the editor is already gone.
    await waitFor(() => expect(document.activeElement?.tagName).toBe('BUTTON'))

    fireEvent.click(screen.getByRole('button'))
    screen.getByRole('textbox', { name: 'Note' }).focus()
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Note' }), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())
    await waitFor(() => expect(document.activeElement?.tagName).toBe('BUTTON'))
  })

  // AUT-1747: a refused save used to be sent twice, because disabling the focused input blurred it while the first save ran.
  it('sends one save per Enter, also when the input blurs while the save runs', async () => {
    let reject!: (error: Error) => void
    const onSave = vi.fn(() => new Promise<void>((_, fail) => { reject = fail }))
    render(<InlineEdit value="WVWZZZ1KZ8W000001" ariaLabel="VIN" onSave={onSave} />)

    fireEvent.click(screen.getByRole('button', { name: 'WVWZZZ1KZ8W000001' }))
    const input = screen.getByRole('textbox', { name: 'VIN' })
    fireEvent.change(input, { target: { value: 'WVWZZZ1KZ8W123456' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.blur(input)
    reject(new Error('conflict'))

    await waitFor(() => expect(screen.getByRole('textbox', { name: 'VIN' })).not.toBeDisabled())
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it('shows the text of describeSaveError at the field and keeps the editor open when the save is refused', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('conflict'))
    render(<InlineEdit value="A" ariaLabel="VIN" onSave={onSave} describeSaveError={() => <span>Taken by Golf</span>} />)

    fireEvent.click(screen.getByRole('button', { name: 'A' }))
    const input = screen.getByRole('textbox', { name: 'VIN' })
    fireEvent.change(input, { target: { value: 'B' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(await screen.findByRole('alert')).toHaveTextContent('Taken by Golf')
    expect(screen.getByRole('textbox', { name: 'VIN' })).toHaveValue('B')
  })

  it('does not send a refused value again on blur, but sends an edited one', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('conflict'))
    render(<InlineEdit value="A" ariaLabel="VIN" onSave={onSave} describeSaveError={() => <span>Taken</span>} />)

    fireEvent.click(screen.getByRole('button', { name: 'A' }))
    const input = screen.getByRole('textbox', { name: 'VIN' })
    fireEvent.change(input, { target: { value: 'B' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await screen.findByRole('alert')
    fireEvent.blur(screen.getByRole('textbox', { name: 'VIN' }))

    expect(onSave).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('textbox', { name: 'VIN' })).toHaveValue('B')

    fireEvent.change(screen.getByRole('textbox', { name: 'VIN' }), { target: { value: 'C' } })
    fireEvent.blur(screen.getByRole('textbox', { name: 'VIN' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2))
  })

  it('shows the draft hint and keeps a schema-refused draft open without a save', async () => {
    const onSave = vi.fn()
    render(
      <InlineEdit
        value="WVWZZZ1KZ8W000001"
        ariaLabel="VIN"
        onSave={onSave}
        schema={z.string().min(17, 'Too short')}
        describeDraft={(draft) => `${draft.length}/17`}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'WVWZZZ1KZ8W000001' }))
    const input = screen.getByRole('textbox', { name: 'VIN' })
    fireEvent.change(input, { target: { value: '123' } })
    expect(screen.getByText('3/17')).toBeInTheDocument()
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(await screen.findByRole('alert')).toHaveTextContent('Too short')
    expect(onSave).not.toHaveBeenCalled()
    expect(screen.getByRole('textbox', { name: 'VIN' })).toHaveValue('123')
  })

  it('links the validation error of a textarea to the textarea', async () => {
    render(
      <InlineEdit
        value="Check pads"
        mode="textarea"
        ariaLabel="Note"
        schema={z.string().min(5, 'Note must have at least 5 characters')}
        onSave={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Check pads' }))
    const textarea = screen.getByRole('textbox', { name: 'Note' })
    fireEvent.change(textarea, { target: { value: 'ok' } })
    fireEvent.keyDown(textarea, { key: 'Enter' })

    expect(await screen.findByRole('alert')).toHaveTextContent('Note must have at least 5 characters')
    expectFieldErrorLinked(textarea, 'Note must have at least 5 characters')
  })

  it('caps the text editor at the length the caller passes', () => {
    render(<InlineEdit value="Hauptstrasse 1" ariaLabel="Straße" maxLength={200} onSave={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Hauptstrasse 1' }))

    expect(screen.getByRole('textbox', { name: 'Straße' })).toHaveAttribute('maxLength', '200')
  })

  it('caps the textarea editor at the length the caller passes', () => {
    render(
      <InlineEdit
        value="Hauptstrasse 1"
        mode="textarea"
        ariaLabel="Straße"
        maxLength={200}
        onSave={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Hauptstrasse 1' }))

    expect(screen.getByRole('textbox', { name: 'Straße' })).toHaveAttribute('maxLength', '200')
  })
})

const mechanics = [
  { value: 'mech-anna', label: 'Anna Berger' },
  { value: 'mech-bernd', label: 'Bernd Hofer' },
  ...Array.from({ length: 40 }, (_, index) => ({
    value: `mech-${index}`,
    label: `Mechaniker ${index}`,
  })),
]

const statuses = [
  { value: 'IN_PROGRESS', label: 'In Bearbeitung' },
  { value: 'WAITING_PARTS', label: 'Wartet auf Teile' },
]

describe('InlineEdit command picker', () => {
  afterEach(() => {
    cleanup()
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 })
  })

  it('WHEN the user opens the mechanic picker and types part of a name THEN only matching mechanics are listed', () => {
    render(
      <InlineEditCommandPicker
        value={null}
        options={mechanics}
        onSave={vi.fn()}
        ariaLabel="Zugewiesener Mechaniker"
        emptyText="Nicht zugewiesen"
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Zugewiesener Mechaniker' }))
    fireEvent.change(screen.getByPlaceholderText('Suchen'), { target: { value: 'ann' } })

    expect(screen.getByRole('option', { name: 'Anna Berger' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Bernd Hofer' })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Mechaniker 0' })).not.toBeInTheDocument()
  })

  it('WHEN the search text is only in an id THEN that option stays hidden', () => {
    render(
      <InlineEditCommandPicker
        value={null}
        options={[
          { value: 'a1e5c0de-1111-4000-8000-000000000001', label: 'Anna Berger' },
          { value: 'unassigned', label: 'Nicht zugewiesen' },
          { value: 'IN_PROGRESS', label: 'In Bearbeitung' },
        ]}
        onSave={vi.fn()}
        ariaLabel="Zugewiesener Mechaniker"
        emptyText="Nicht zugewiesen"
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Zugewiesener Mechaniker' }))
    const search = screen.getByPlaceholderText('Suchen')
    fireEvent.change(search, { target: { value: 'a1e5' } })
    expect(screen.queryByRole('option', { name: 'Anna Berger' })).not.toBeInTheDocument()

    fireEvent.change(search, { target: { value: 'un' } })
    expect(screen.queryByRole('option', { name: 'Nicht zugewiesen' })).not.toBeInTheDocument()

    fireEvent.change(search, { target: { value: 'prog' } })
    expect(screen.queryByRole('option', { name: 'In Bearbeitung' })).not.toBeInTheDocument()

    fireEvent.change(search, { target: { value: 'anna' } })
    expect(screen.getByRole('option', { name: 'Anna Berger' })).toBeInTheDocument()
  })

  it('WHEN the user picks a status with Enter THEN the value is saved and the picker closes', () => {
    const onSave = vi.fn((): Promise<void> => new Promise(() => undefined))
    render(
      <InlineEditCommandPicker
        value="WAITING_PARTS"
        options={statuses}
        saveMode="optimistic"
        onSave={onSave}
        ariaLabel="Aufgabenstatus"
        emptyText="Nicht gesetzt"
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Aufgabenstatus' }))
    const search = screen.getByPlaceholderText('Suchen')
    fireEvent.change(search, { target: { value: 'bearb' } })
    fireEvent.keyDown(search, { key: 'Enter' })

    expect(onSave).toHaveBeenCalledWith('IN_PROGRESS')
    expect(screen.queryByRole('option', { name: 'In Bearbeitung' })).not.toBeInTheDocument()
  })

  it('WHEN the user presses Esc THEN the picker closes without saving', () => {
    const onSave = vi.fn()
    render(
      <InlineEditCommandPicker
        value="IN_PROGRESS"
        options={statuses}
        onSave={onSave}
        ariaLabel="Aufgabenstatus"
        emptyText="Nicht gesetzt"
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Aufgabenstatus' }))
    fireEvent.keyDown(screen.getByPlaceholderText('Suchen'), { key: 'Escape' })

    expect(onSave).not.toHaveBeenCalled()
    expect(screen.queryByPlaceholderText('Suchen')).not.toBeInTheDocument()
  })

  it('WHEN the desktop trigger opens THEN it is a dialog and expanded toggles', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 })
    const pickers = [
      {
        ariaLabel: 'Zugewiesener Mechaniker',
        emptyText: 'Nicht zugewiesen',
        value: null,
        options: mechanics.slice(0, 1),
      },
      {
        ariaLabel: 'Zugesagter Termin',
        emptyText: 'Nicht gesetzt',
        value: '2026-08-21',
        options: [{ value: '2026-08-21', label: '21.08.2026' }],
      },
      {
        ariaLabel: 'Aufgabenstatus',
        emptyText: 'Nicht begonnen',
        value: 'NOT_STARTED',
        options: [{ value: 'NOT_STARTED', label: 'Nicht begonnen' }],
        appearance: 'badge' as const,
        badgeStatus: 'NOT_STARTED',
      },
    ]

    for (const picker of pickers) {
      const { unmount } = render(<InlineEditCommandPicker {...picker} onSave={vi.fn()} />)
      const trigger = screen.getByRole('button', { name: picker.ariaLabel })
      expect(trigger).toHaveAttribute('aria-haspopup', 'dialog')
      expect(trigger).toHaveAttribute('aria-expanded', 'false')

      fireEvent.click(trigger)
      expect(trigger).toHaveAttribute('aria-expanded', 'true')

      fireEvent.click(trigger)
      expect(trigger).toHaveAttribute('aria-expanded', 'false')
      unmount()
    }
  })

  it('WHEN the viewport is 375px THEN the picker opens as a bottom sheet with ≥44px rows', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 })
    render(
      <InlineEditCommandPicker
        value="mech-anna"
        options={mechanics.slice(0, 2)}
        onSave={vi.fn()}
        ariaLabel="Zugewiesener Mechaniker"
        emptyText="Nicht zugewiesen"
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Zugewiesener Mechaniker' }))

    const sheet = screen.getByRole('dialog')
    expect(sheet).toHaveAttribute('data-side', 'bottom')
    const row = screen.getByRole('option', { name: 'Anna Berger' })
    expect(Number.parseFloat(row.style.minHeight)).toBeGreaterThanOrEqual(44)
  })

  it('keeps a select border and chevron on a field, and a status badge on a status', () => {
    const { rerender } = render(
      <InlineEditCommandPicker
        value={null}
        options={mechanics.slice(0, 1)}
        onSave={vi.fn()}
        ariaLabel="Zugewiesener Mechaniker"
        emptyText="Nicht zugewiesen"
      />,
    )

    const field = screen.getByRole('button', { name: 'Zugewiesener Mechaniker' })
    expect(field.className).toContain('h-9')
    expect(field.className).toContain('border-input')
    expect(field.querySelector('svg')).not.toBeNull()

    rerender(
      <InlineEditCommandPicker
        value="NOT_STARTED"
        options={[{ value: 'NOT_STARTED', label: 'Nicht begonnen' }]}
        appearance="badge"
        badgeStatus="NOT_STARTED"
        onSave={vi.fn()}
        ariaLabel="Aufgabenstatus"
        emptyText="Nicht begonnen"
      />,
    )

    const badge = screen.getByText('Nicht begonnen')
    expect(badge.className).toContain('rounded-md')
    expect(badge.className).toContain('border')
    expect(screen.getByRole('button', { name: 'Aufgabenstatus' }).className).not.toContain('border-input')
  })

  it('WHEN the role may not change the field THEN the picker is not offered', () => {
    render(
      <InlineEditCommandPicker
        value="IN_PROGRESS"
        options={statuses}
        readOnly
        onSave={vi.fn()}
        ariaLabel="Aufgabenstatus"
        emptyText="Nicht gesetzt"
      />,
    )

    expect(screen.queryByRole('button', { name: 'Aufgabenstatus' })).not.toBeInTheDocument()
    expect(screen.getByText('In Bearbeitung')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('Suchen')).not.toBeInTheDocument()
  })
})

describe('InlineEdit saveOnLeave (AUT-4035)', () => {
  afterEach(() => {
    cleanup()
  })

  function typeInto(onSave: () => void, text: string, saveOnLeave = true) {
    const view = render(<InlineEdit value='alt' ariaLabel='Note' onSave={onSave} saveOnLeave={saveOnLeave} />)
    fireEvent.click(screen.getByRole('button', { name: 'alt' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Note' }), { target: { value: text } })
    return view
  }

  const leaveIsHeld = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

  it('saves an open draft when the editor goes away without a blur, and asks before a reload until then', () => {
    const onSave = vi.fn()
    const view = typeInto(onSave, 'neu')

    expect(leaveIsHeld()).toBe(true)
    view.unmount()

    expect(onSave).toHaveBeenCalledExactlyOnceWith('neu', 'alt')
    expect(leaveIsHeld()).toBe(false)
  })

  it.each([
    ['an unchanged draft', 'alt', true],
    ['an editor without the option', 'neu', false],
  ])('does not save %s on leaving', (_name, text, saveOnLeave) => {
    const onSave = vi.fn()

    typeInto(onSave, text, saveOnLeave).unmount()

    expect(onSave).not.toHaveBeenCalled()
  })

  it('does not save a draft cancelled with Escape', () => {
    const onSave = vi.fn()
    const view = typeInto(onSave, 'neu')

    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Note' }), { key: 'Escape' })
    view.unmount()

    expect(onSave).not.toHaveBeenCalled()
  })

  it('does not send a draft twice that a blur already saved', () => {
    const onSave = vi.fn()
    const view = typeInto(onSave, 'neu')

    fireEvent.blur(screen.getByRole('textbox', { name: 'Note' }))
    view.unmount()

    expect(onSave).toHaveBeenCalledTimes(1)
  })
})

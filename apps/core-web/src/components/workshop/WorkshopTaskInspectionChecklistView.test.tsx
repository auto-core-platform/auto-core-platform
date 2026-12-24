import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { INSPECTION_NOTES_MAX_LENGTH } from '@/constants/field-limits'
import { deWorkshop } from '@/test/de-workshop'
import { WorkshopTaskInspectionChecklistView } from './WorkshopTaskInspectionChecklistView'

const CHECKLIST = {
  title: 'Checkliste',
  items: [{ id: 'item-1', label_snapshot: 'Bremsbeläge', passed: null, notes: null }],
}

function renderView() {
  render(
    <WorkshopTaskInspectionChecklistView
      checklist={CHECKLIST}
      saving={false}
      onSave={vi.fn(async () => true)}
    />,
  )
  return screen.getByLabelText(
    deWorkshop.inspection.checklist.noteAria.replace('{{label}}', 'Bremsbeläge'),
  )
}

describe('WorkshopTaskInspectionChecklistView', () => {
  it('caps the note input at the length the API accepts', () => {
    expect(renderView()).toHaveAttribute('maxLength', String(INSPECTION_NOTES_MAX_LENGTH))
  })
})

/** As on the task and mechanic pages: the server answer arrives as new `checklist` data. */
describe('a typed note', () => {
  const view = (notes: string | null, onSave: (id: string, values: object) => Promise<boolean>) => (
    <WorkshopTaskInspectionChecklistView
      checklist={{ ...CHECKLIST, items: [{ ...CHECKLIST.items[0], notes }] }}
      onSave={onSave}
    />
  )
  const field = () => screen.getByRole('textbox')
  const type = (value: string) => fireEvent.change(field(), { target: { value } })
  const leave = () => act(async () => { fireEvent.blur(field()) })

  it('follows the server once it is saved', async () => {
    const onSave = vi.fn(async () => true)
    const { rerender } = render(view(null, onSave))
    type('Meine')
    await leave()
    expect(onSave.mock.calls).toEqual([['item-1', { notes: 'Meine' }]])
    rerender(view('Meine', onSave))
    // Also when someone else removes it, which looks like the state before the own save.
    rerender(view(null, onSave))
    expect(field()).toHaveValue('')

    await leave()
    expect(onSave.mock.calls).toEqual([['item-1', { notes: 'Meine' }]])
  })

  it('stays in the field when saving failed, and is sent again on leaving it', async () => {
    const onSave = vi.fn(async () => false)
    render(view(null, onSave))
    type('Meine')
    await leave()
    expect(field()).toHaveValue('Meine')

    await leave()
    expect(onSave.mock.calls).toEqual([['item-1', { notes: 'Meine' }], ['item-1', { notes: 'Meine' }]])
  })

  it.each([
    ['is left once more', async () => leave()],
    ['gets a character that is deleted again', async () => {
      type('Meine!')
      type('Meine')
      await leave()
    }],
  ])('stays in the field when it %s during a save that then fails', async (_case, touch) => {
    let answer = (_saved: boolean) => {}
    const onSave = vi.fn(() => new Promise<boolean>((resolve) => { answer = resolve }))
    const { rerender } = render(view(null, onSave))
    type('Meine')
    await leave()
    // The page shows the own text already, before the server has it.
    rerender(view('Meine', onSave))
    await touch()
    expect(onSave).toHaveBeenCalledTimes(1)
    rerender(view(null, onSave))
    await act(async () => answer(false))

    expect(field()).toHaveValue('Meine')
  })

  it('follows the server when the own text was changed during the save and changed back after it', async () => {
    let answer = (_saved: boolean) => {}
    const onSave = vi.fn(() => new Promise<boolean>((resolve) => { answer = resolve }))
    const { rerender } = render(view(null, onSave))
    type('Meine')
    await leave()
    rerender(view('Meine', onSave))
    type('Meine!')
    await act(async () => answer(true))
    type('Meine')
    await leave()
    rerender(view('Koll', onSave))
    expect(field()).toHaveValue('Koll')

    await leave()
    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it('keeps a newer text typed while the save runs, without calling the own save a change', async () => {
    let answer = (_saved: boolean) => {}
    const onSave = vi.fn(() => new Promise<boolean>((resolve) => { answer = resolve }))
    const { rerender } = render(view(null, onSave))
    type('Meine')
    await leave()
    rerender(view('Meine', onSave))
    type('Meine, länger')
    await act(async () => answer(true))

    expect(field()).toHaveValue('Meine, länger')
    expect(screen.queryByTestId('inspection-note-changed')).toBeNull()
  })

  it('says so when someone else removed the note meanwhile', () => {
    const onSave = vi.fn(async () => true)
    const { rerender } = render(view('Alt', onSave))
    type('Alt, ergänzt')
    rerender(view(null, onSave))

    expect(field()).toHaveValue('Alt, ergänzt')
    expect(screen.getByTestId('inspection-note-changed')).toHaveTextContent(
      deWorkshop.orderHeader.pickup.changed.replace('{{value}}', deWorkshop.orderDetail.conflict.empty),
    )
  })
})

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EntityActionDefinition } from '@/features/actions/entity-action'
import { useRecordActions, type PageStep } from './page-actions'

const published = vi.hoisted(() => vi.fn())
vi.mock('@/access/use-access', () => ({ useAccess: () => ({}) }))
vi.mock('@/features/actions/use-current-record-actions', () => ({ usePublishCurrentRecordActions: published }))
afterEach(() => { cleanup(); published.mockClear() })

type Item = { id: string; sent: boolean }
type Action = EntityActionDefinition<Item, undefined>
const action = (id: string, more: Partial<Action> = {}) => ({ id, label: id, isAllowed: () => true, isEnabled: () => true, run: vi.fn(), ...more }) as Action
const record: Item = { id: '1', sent: true }
const stepsOf = (steps: readonly PageStep<Item, undefined>[]) =>
  renderHook(() => useRecordActions('invoice', { record, context: undefined, steps, name: 'R-1' })).result.current

describe('useRecordActions', () => {
  it('leaves out what the member may not do or what does not apply', () => {
    expect(stepsOf([
      { place: 'main', action: action('a.forbidden', { isAllowed: () => false }) },
      { place: 'more', action: action('a.hidden', { isEnabled: () => false }) },
    ])).toEqual([])
  })

  it('names the reason of the registry action, and a reason of the page wins', () => {
    const blocked = action('a.send', { isEnabled: ({ sent }) => !sent, whenUnavailable: 'disable', unavailableReason: () => 'Schon gesendet' })
    expect(stepsOf([{ place: 'main', action: blocked }])[0]).toMatchObject({ disabled: true, reason: 'Schon gesendet', note: 'Schon gesendet' })
    expect(stepsOf([{ place: 'main', action: blocked, reason: 'Speichern läuft' }])[0]).toMatchObject({ disabled: true, reason: 'Speichern läuft' })
  })

  it('gives a reason that stands on the page to the page, not to the menu entry', () => {
    const [entry] = stepsOf([{ place: 'more', action: action('a.send'), reason: 'Keine Adresse', reasonOnPage: true }])
    expect(entry).toMatchObject({ disabled: true, reason: 'Keine Adresse', note: null, describedBy: 'a.send-reason' })
  })

  it('locks a step that waits for unsaved input, but keeps it in Ctrl+K', () => {
    const send = action('a.send')
    expect(stepsOf([{ place: 'more', action: send, pending: true }])[0]).toMatchObject({ disabled: true, reason: null })
    expect(published.mock.calls[0]?.[2]).toEqual([send])
  })

  it('tells Ctrl+K which steps are blocked, but not the ones that only wait for unsaved input', () => {
    stepsOf([
      { place: 'main', action: action('a.send'), reason: 'Keine Adresse' },
      { place: 'more', action: action('a.run'), loading: true },
      { place: 'more', action: action('a.save'), pending: true },
    ])
    expect(published.mock.calls[0]?.[6]).toEqual(['a.send', 'a.run'])
  })

  it('starts no step, on the page or in Ctrl+K, while one of the record is running', () => {
    const steps: PageStep<Item, undefined>[] = [{ place: 'main', action: { ...action('a.send'), href: () => '/next' } }, { place: 'more', action: action('a.save'), pending: true }]
    const { result } = renderHook(() => useRecordActions('invoice', { record, context: undefined, steps, name: 'R-1', busy: true }))
    // A link would stay clickable.
    expect(result.current.every((entry) => entry.href === undefined)).toBe(true)
    expect(result.current.map((entry) => entry.disabled)).toEqual([true, true])
    expect(published.mock.calls[0]?.[2]).toEqual([])
    expect(published.mock.calls[0]?.[6]).toEqual(['a.send', 'a.save'])
  })

  it('marks a step red that ends something', () => {
    expect(stepsOf([{ place: 'status', action: action('a.cancel'), danger: true }])[0]).toMatchObject({ danger: true })
  })

  it('gives the link of a step that opens a page and runs any other step with the record', () => {
    const run = vi.fn()
    const [open, print] = stepsOf([{ place: 'new', action: action('a.open', { href: ({ id }) => `/x/${id}` }) }, { place: 'documents', action: action('a.print', { run }) }])
    expect(open?.href).toBe('/x/1')
    act(() => print?.run())
    expect(run.mock.calls[0]?.[0]).toBe(record)
  })

  it('offers the same steps in Ctrl+K, without the ones that cannot run now', () => {
    const send = action('a.send'), print = action('a.print')
    stepsOf([{ place: 'main', action: send, loading: true }, { place: 'documents', action: print }])
    expect(published.mock.calls[0]?.[2]).toEqual([print])
  })
})

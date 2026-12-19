import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RequestedTextNote } from './RequestedTextNote'
import { changeUiLanguage } from '@/lib/i18n'

describe('RequestedTextNote', () => {
  beforeEach(async () => {
    await changeUiLanguage('de')
  })
  afterEach(cleanup)

  it('keeps the mechanic text visible next to the linked article name', () => {
    render(<RequestedTextNote requestedText='Kennzeichenhalter vorne' description='Wiper Blades' />)
    expect(screen.getByTestId('requested-text-note').textContent).toBe('Angefordert: Kennzeichenhalter vorne')
  })

  it.each([[null], [''], ['  wiper blades ']])('renders nothing for %j', (requestedText) => {
    render(<RequestedTextNote requestedText={requestedText} description='Wiper Blades' />)
    expect(screen.queryByTestId('requested-text-note')).toBeNull()
  })

  it('treats a legacy "N/A · " description as equal to the same request text', () => {
    render(<RequestedTextNote requestedText='Dichtung' description='N/A · Dichtung' />)
    expect(screen.queryByTestId('requested-text-note')).toBeNull()
  })
})

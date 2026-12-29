import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { changeUiLanguage } from '@/lib/i18n'
import type { PickStagingProgress } from '../pick-progress'
import { PickProgressBadges } from './PickProgressBadges'

const begun: PickStagingProgress = { done: 0, total: 3, started: 1, state: 'partial' }
const untouched: PickStagingProgress = { done: 0, total: 3, started: 0, state: 'open' }

describe('PickProgressBadges (AUT-4093)', () => {
  afterEach(cleanup)

  it.each([
    ['de' as const, 'Teilweise', '0 von 3 Positionen fertig, 1 begonnen'],
    ['en' as const, 'Partial', '0 of 3 lines done, 1 started'],
  ])('says partial and counts the started line (%s)', async (language, state, text) => {
    await changeUiLanguage(language)
    render(<PickProgressBadges progress={begun} />)
    expect(screen.getByText(state)).toBeInTheDocument()
    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it('stays as before for an untouched order', async () => {
    await changeUiLanguage('de')
    render(<PickProgressBadges progress={untouched} />)
    expect(screen.getByText('0/3 bereitgelegt')).toBeInTheDocument()
    expect(screen.queryByText('Teilweise')).not.toBeInTheDocument()
  })
})

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import type { WorkshopCapacityWeek } from '@/api/workshop'
import { registerGermanUiForTests } from '@/test/german-ui'
import { CapacityDayStaffing } from './CapacityDayStaffing'

registerGermanUiForTests()

const day = {
  isClosed: false,
  mechanicCount: 3,
  presentMechanicCount: 3,
  availableHours: 21.25,
  absentMechanicNames: ['Lukas Hofer'],
  absentMechanics: [{ name: 'Lukas Hofer', dayPart: 'MORNING' }],
} as WorkshopCapacityWeek['days'][number]

describe('CapacityDayStaffing', () => {
  afterEach(cleanup)

  it('names the half day of an absent mechanic in the day view (AUT-3083)', async () => {
    render(<CapacityDayStaffing day={day} showAbsent />)
    expect(await screen.findByText(/Lukas Hofer \(Vormittag\)/)).toBeVisible()
  })
})

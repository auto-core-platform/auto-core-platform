import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { MechanicTaskDetail } from '@/api/mechanic'
import { deWorkshop } from '@/test/de-workshop'
import { LaborItemsCard } from './LaborItemsCard'

type LaborLine = MechanicTaskDetail['lineItems'][number]

const labor = deWorkshop.mechanic.taskDetail.labor

describe('LaborItemsCard', () => {
  it('uses the canonical Labor heading', () => {
    const laborItems: LaborLine[] = [
      {
        id: 'labor-1',
        type: 'LABOR',
        itemNo: 'ENG-001',
        description: 'Engine diagnostic',
        qty: 1,
        blocksCompletion: false,
      },
    ]

    render(<LaborItemsCard laborItems={laborItems} />)

    expect(screen.getByText(labor.title, { selector: 'h2' })).toBeInTheDocument()
    expect(screen.getByText('Engine diagnostic')).toBeInTheDocument()
    expect(screen.getByText('ENG-001')).toBeInTheDocument()
    expect(screen.getByText(labor.hours_one.replace('{{hours}}', '1'))).toBeInTheDocument()
    expect(screen.queryByText('Labour', { selector: 'h2' })).not.toBeInTheDocument()
  })

  it('falls back to the description when a labor code is missing', () => {
    const laborItems: LaborLine[] = [
      {
        id: 'labor-2',
        type: 'LABOR',
        itemNo: '',
        description: 'General labor',
        qty: 2,
        blocksCompletion: false,
      },
    ]

    render(<LaborItemsCard laborItems={laborItems} />)

    expect(screen.getByText('General labor')).toBeInTheDocument()
    expect(screen.getByText(labor.hours_other.replace('{{hours}}', '2'))).toBeInTheDocument()
  })

  it('hides the generic AW code and shows hours in de-AT', () => {
    const laborItems: LaborLine[] = [
      {
        id: 'labor-3',
        type: 'LABOR',
        itemNo: 'AW',
        description: 'Motoröl und Ölfilter wechseln',
        qty: 0.6,
        blocksCompletion: false,
      },
    ]

    render(<LaborItemsCard laborItems={laborItems} />)

    expect(screen.getByText('Motoröl und Ölfilter wechseln')).toBeInTheDocument()
    expect(screen.queryByText(/AW/)).not.toBeInTheDocument()
    expect(screen.getByText(labor.hours_other.replace('{{hours}}', '0,6'))).toBeInTheDocument()
  })

  it('shows the planned hours of a fixed-price line, and none without a time (AUT-4352)', () => {
    const fixed = (id: string, plannedHours: number): LaborLine => ({
      id,
      type: 'LABOR',
      description: id,
      qty: 1,
      plannedHours,
      blocksCompletion: false,
    })

    render(<LaborItemsCard laborItems={[fixed('timed', 2.5), fixed('untimed', 0)]} />)

    expect(screen.getByText(labor.hours_other.replace('{{hours}}', '2,5'))).toBeInTheDocument()
    expect(screen.getAllByText(/Std\./)).toHaveLength(1)
  })
})

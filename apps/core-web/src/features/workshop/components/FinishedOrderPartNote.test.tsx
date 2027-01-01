import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { workshopOrderDetailQueryOptions } from '@/api/workshop'
import { deWorkshop } from '@/test/de-workshop'
import { registerGermanUiForTests } from '@/test/german-ui'
import { FinishedOrderPartNote } from './FinishedOrderPartNote'

const texts = deWorkshop.partBlockers

function renderNote(status: string) {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
  client.setQueryData(workshopOrderDetailQueryOptions('order-1').queryKey, { id: 'order-1', status })
  render(
    <QueryClientProvider client={client}>
      <div data-workshop-task-id='task-1' data-testid='task-row' tabIndex={-1} />
      <FinishedOrderPartNote orderId='order-1' taskId='task-1' />
    </QueryClientProvider>,
  )
}

describe('FinishedOrderPartNote (AUT-4827)', () => {
  registerGermanUiForTests()
  afterEach(cleanup)

  it('names the next step on a finished order and leads to the task', () => {
    renderNote('COMPLETED')

    expect(screen.getByText(texts.finishedOrderNote)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: texts.finishedOrderLink }))
    expect(screen.getByTestId('task-row')).toHaveFocus()
  })

  it('says nothing on an open order', () => {
    renderNote('IN_PROGRESS')
    expect(screen.queryByText(texts.finishedOrderNote)).toBeNull()
  })
})

import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { GlobalErrorBoundary } from './GlobalErrorBoundary'

registerGermanUiForTests()

it('keeps raw exception text out of the application recovery screen', () => {
  function BrokenView(): never {
    throw new Error('Internal diagnostic detail')
  }

  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    render(
      <GlobalErrorBoundary>
        <BrokenView />
      </GlobalErrorBoundary>,
    )

    expect(screen.queryByText('Internal diagnostic detail')).not.toBeInTheDocument()
  } finally {
    log.mockRestore()
  }
})

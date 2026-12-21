import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import { AdjustQuantityField } from './adjust-count-mode'

registerGermanUiForTests()

describe('AdjustQuantityField (AUT-2562)', () => {
  afterEach(cleanup)

  it.each(['delta', 'count'] as const)('WHEN the %s field has no error THEN no help text renders under it', (mode) => {
    const { container } = render(
      <AdjustQuantityField mode={mode} quantityText="" onQuantityChange={vi.fn()} quantityError={null} reason={null} countPreview={null} />,
    )
    expect(screen.getByRole('textbox')).toBeInTheDocument()
    expect(container.querySelector('p')).toBeNull()
    expect(container.textContent).not.toMatch(/Negative Werte|Ist-Menge/)
  })
})

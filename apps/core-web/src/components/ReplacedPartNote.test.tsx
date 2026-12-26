import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { ReplacedPartNote } from './ReplacedPartNote'

registerGermanUiForTests()
afterEach(cleanup)

describe('ReplacedPartNote', () => {
  it('names the ordered part and both prices when the customer price stayed', () => {
    render(<ReplacedPartNote replacesItemNo="A-1" listPrice="95.00" unitPrice={80} />)
    expect(screen.getByTestId('replaced-part-note')).toHaveTextContent(/ersetzt A-1.*Listenpreis netto.*95,00.*VK netto.*80,00/)
  })

  it('renders nothing for an unchanged line', () => {
    render(<ReplacedPartNote replacesItemNo={null} />)
    expect(screen.queryByTestId('replaced-part-note')).not.toBeInTheDocument()
  })
})

import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { CustomerPhoneNumber } from '@/lib/phone-digits'
import { registerGermanUiForTests } from '@/test/german-ui'
import deCommon from '../../../../../locales/de/common.json'
import { CustomerOtherPhones } from './CustomerOtherPhones'

registerGermanUiForTests()

const MOBILE: CustomerPhoneNumber = { phone: '+43 664 1000001', kind: 'MOBILE', note: null }
const WORK: CustomerPhoneNumber = { phone: '0316 555123', kind: 'WORK', note: 'ab 17 Uhr' }
const name = deCommon.customerPhones.others

const open = () => {
  fireEvent.click(screen.getByRole('button', { name }))
  return screen.getByRole('dialog', { name })
}

describe('CustomerOtherPhones (AUT-4905)', () => {
  it.each([
    { title: 'the list was not loaded', phones: undefined },
    { title: 'there is no other number', phones: [] },
    { title: 'the only number is already shown in another spelling', phones: [MOBILE] },
  ])('renders nothing when $title', ({ phones }) => {
    const { container } = render(<CustomerOtherPhones phones={phones} shown={['0664 1000001', null]} callable />)
    expect(container).toBeEmptyDOMElement()
  })

  it('opens the other numbers with kind, note and a call link', () => {
    render(<CustomerOtherPhones phones={[MOBILE, WORK]} shown={[MOBILE.phone]} callable />)
    const list = open()

    expect(list).toHaveTextContent('Arbeit, ab 17 Uhr')
    expect(list).not.toHaveTextContent(MOBILE.phone)
    expect(within(list).getByRole('link', { name: /0316 555123/ })).toHaveAttribute('href', 'tel:0316555123')
  })

  it('shows plain text where no call is allowed', () => {
    render(<CustomerOtherPhones phones={[WORK]} callable={false} />)
    const list = open()

    expect(list).toHaveTextContent(WORK.phone)
    expect(within(list).queryByRole('link')).not.toBeInTheDocument()
  })

  it('does not trigger the click of the row around it', () => {
    const onRowClick = vi.fn()
    render(
      <div role='presentation' onClick={onRowClick}>
        <CustomerOtherPhones phones={[WORK]} callable={false} />
      </div>,
    )
    fireEvent.click(within(open()).getByText(WORK.phone))

    expect(onRowClick).not.toHaveBeenCalled()
  })
})

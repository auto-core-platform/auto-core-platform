import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as customersApi from '@/api/customers'
import { changeUiLanguage } from '@/lib/i18n'
import type { CustomerPhoneNumber } from '@/lib/phone-digits'
import { deCustomers } from '@/test/de-customers'
import { registerGermanUiForTests } from '@/test/german-ui'
import deCommon from '../../../../../locales/de/common.json'
import enCommon from '../../../../../locales/en/common.json'
import enCustomers from '../../../../../locales/en/customers.json'
import { CustomerPhonesDialog } from './CustomerPhonesDialog'

registerGermanUiForTests()

vi.mock('@/api/customers')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const copy = deCommon.customerPhones
const MOBILE: CustomerPhoneNumber = { phone: '0664 1000001', kind: 'MOBILE', note: null }
const WORK: CustomerPhoneNumber = { phone: '0316 555123', kind: 'WORK', note: 'ab 17 Uhr' }
const PLAIN: CustomerPhoneNumber = { phone: '0512 200300', kind: null, note: null }

const save = vi.fn()
const onOpenChange = vi.fn()
const onPreferredSaved = vi.fn()

function openEditor(phone_numbers: CustomerPhoneNumber[]) {
  const customer = { id: 'cust-1', phone: phone_numbers[0]?.phone ?? null, phone_numbers }
  render(
    <CustomerPhonesDialog customer={customer as never} open onOpenChange={onOpenChange} onPreferredSaved={onPreferredSaved} />,
  )
}

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const numberInputs = () => screen.getAllByLabelText(copy.number)
const type = (row: number, value: string) => fireEvent.change(numberInputs()[row], { target: { value } })
const sent = () => save.mock.calls[0][0]

describe('CustomerPhonesDialog (AUT-4905)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    save.mockResolvedValue({ id: 'cust-1' })
    vi.mocked(customersApi.useUpdateCustomer).mockReturnValue({ mutateAsync: save, isPending: false } as never)
  })

  it('adds a number with kind and note and keeps an unchanged number without a kind', async () => {
    openEditor([PLAIN])
    press(copy.add)
    type(1, ' 0316 555123 ')
    fireEvent.change(screen.getAllByLabelText(copy.kindLabel)[1], { target: { value: 'WORK' } })
    fireEvent.change(screen.getAllByLabelText(copy.note)[1], { target: { value: 'ab 17 Uhr' } })
    press(deCommon.actions.save)

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(sent()).toEqual({ id: 'cust-1', data: { phone_numbers: [PLAIN, WORK] }, seen: { phone_numbers: [PLAIN] } })
    expect(toast.success).toHaveBeenCalledWith(deCustomers.detail.updated)
    expect(onPreferredSaved).not.toHaveBeenCalled()
  })

  it('sends the chosen preferred number first and reports it', async () => {
    openEditor([MOBILE, WORK])
    fireEvent.click(screen.getAllByRole('radio', { name: copy.preferred })[1])
    press(deCommon.actions.save)

    await waitFor(() => expect(onPreferredSaved).toHaveBeenCalledWith(WORK.phone))
    expect(sent().data).toEqual({ phone_numbers: [WORK, MOBILE] })
  })

  it('moves the preference to the first remaining number when the preferred one is removed', async () => {
    openEditor([MOBILE, WORK])
    fireEvent.click(screen.getAllByRole('button', { name: copy.remove })[0])
    expect(screen.getByRole('radio', { name: copy.preferred })).toBeChecked()
    press(deCommon.actions.save)

    await waitFor(() => expect(sent().data).toEqual({ phone_numbers: [WORK] }))
  })

  it('removes all numbers with an empty list', async () => {
    openEditor([MOBILE])
    press(copy.remove)
    press(deCommon.actions.save)

    await waitFor(() => expect(sent().data).toEqual({ phone_numbers: [] }))
  })

  it.each([
    { title: 'a number that is too short', value: '123', text: copy.invalid },
    { title: 'the same number in another spelling', value: '+43 664 1000001', text: copy.duplicate },
  ])('refuses $title at its row and sends nothing', ({ value, text }) => {
    openEditor([MOBILE])
    press(copy.add)
    type(1, value)
    press(deCommon.actions.save)

    expect(numberInputs()[1]).toHaveAccessibleDescription(text)
    expect(numberInputs()[0]).not.toHaveAttribute('aria-invalid')
    expect(save).not.toHaveBeenCalled()
  })

  it('keeps an old stored number that would be invalid today', async () => {
    const legacy = { phone: 'Kl. 12', kind: null, note: null }
    openEditor([legacy])
    press(copy.add)
    type(1, PLAIN.phone)
    press(deCommon.actions.save)

    await waitFor(() => expect(sent().data).toEqual({ phone_numbers: [legacy, PLAIN] }))
  })

  it('shows a refusal of the server at the row it names', async () => {
    save.mockRejectedValue(
      Object.assign(new Error('refused'), {
        status: 400,
        data: { code: 'CUSTOMER_PHONE_DUPLICATE', field_issues: [{ field: 'phone_numbers.1.phone', code: 'duplicate' }] },
      }),
    )
    openEditor([MOBILE, WORK])
    // The second row becomes the first entry of the sent list, so index 1 is the first row.
    fireEvent.click(screen.getAllByRole('radio', { name: copy.preferred })[1])
    press(deCommon.actions.save)

    await waitFor(() => expect(numberInputs()[0]).toHaveAccessibleDescription(copy.duplicate))
    expect(toast.error).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('reports any other failure and keeps the input', async () => {
    save.mockRejectedValue(new Error('offline'))
    openEditor([MOBILE])
    type(0, '0664 9999999')
    press(deCommon.actions.save)

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deCustomers.detail.updateFailed))
    expect(numberInputs()[0]).toHaveValue('0664 9999999')
    expect(onPreferredSaved).not.toHaveBeenCalled()
  })

  it('closes without a save when nothing changed', async () => {
    openEditor([MOBILE, WORK])
    press(deCommon.actions.save)

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(save).not.toHaveBeenCalled()
  })

  it('asks before changed input is lost', async () => {
    openEditor([MOBILE])
    type(0, '0664 9999999')
    press(deCommon.actions.cancel)

    expect(await screen.findByRole('alertdialog')).toHaveTextContent(deCommon.discardChanges.title)
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('stops at five numbers and says why, in English', async () => {
    await changeUiLanguage('en')
    openEditor(['1', '2', '3', '4'].map((end) => ({ ...PLAIN, phone: `0512 20030${end}` })))
    const dialog = screen.getByRole('dialog', { name: enCustomers.phones.title })
    const add = within(dialog).getByRole('button', { name: enCommon.customerPhones.add })
    fireEvent.click(add)

    expect(within(dialog).getAllByLabelText(enCommon.customerPhones.number)).toHaveLength(5)
    expect(add).toBeDisabled()
    expect(add).toHaveAccessibleDescription('5 numbers at most')
    expect(within(dialog).getAllByRole('option', { name: enCommon.customerPhones.kind.none })).toHaveLength(5)
  })
})

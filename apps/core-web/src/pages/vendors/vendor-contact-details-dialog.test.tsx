import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { Vendor } from '@/api/types'
import deFinance from '../../../../../locales/de/finance.json'
import { VendorContactDetails } from './vendor-contact-details'
import type { VendorContactsSave } from './vendor-contacts-draft'

const contacts = deFinance.vendors.detail.contacts
const vendor = { id: 'vendor-1', name: 'Lieferant', contacts: [] } as unknown as Vendor
const rowPhone = (n: number) => `${contacts.personN.replace('{{n}}', String(n))}: ${contacts.personPhone}`

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

function openNewRow(shown: Vendor = vendor) {
  const onSave = vi.fn(async (_payload: VendorContactsSave) => {})
  render(
    <QueryClientProvider client={new QueryClient()}>
      <VendorContactDetails vendor={shown} canEdit onSave={onSave} />
    </QueryClientProvider>,
  )
  press(contacts.edit)
  press(contacts.add)
  return onSave
}

describe('vendor contact name or role (AUT-3713)', () => {
  it('WHEN only role and phone are entered THEN the contact is sent', async () => {
    const onSave = openNewRow()
    fill(contacts.role, 'Bestellannahme')
    fill(rowPhone(1), '+43 1 555')
    press(deFinance.actions.save)

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0][0].contacts).toEqual([{ name: '', role: 'Bestellannahme', phone: '+43 1 555', email: null }])
  })

  it('WHEN name and role are missing THEN the field says so, nothing is saved and the input stays', () => {
    const onSave = openNewRow()
    fill(rowPhone(1), '+43 1 555')
    press(deFinance.actions.save)

    const name = screen.getByLabelText(contacts.name)
    expect(name).toHaveAttribute('aria-invalid', 'true')
    expect(name).toHaveAccessibleDescription(contacts.nameOrRoleRequired)
    expect(screen.getByLabelText(rowPhone(1))).toHaveValue('+43 1 555')
    expect(onSave).not.toHaveBeenCalled()
  })

  it('WHEN a row is removed THEN the error does not move to another row', () => {
    openNewRow()
    press(contacts.add)
    fill(rowPhone(1), '+43 1')
    press(deFinance.actions.save)
    expect(screen.getByRole('alert')).toHaveTextContent(contacts.nameOrRoleRequired)

    fireEvent.click(screen.getAllByRole('button', { name: contacts.remove })[0])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('WHEN an added row stays completely empty THEN it is dropped without a save', async () => {
    const onSave = openNewRow()
    press(deFinance.actions.save)

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(onSave).not.toHaveBeenCalled()
  })

  it('WHEN a stored contact has only a role THEN the role is its title', () => {
    render(
      <VendorContactDetails
        vendor={{ ...vendor, contacts: [{ name: '', role: 'Bestellannahme', phone: '+43 1 555', email: null }] }}
        canEdit={false}
        onSave={vi.fn()}
      />,
    )

    expect(screen.getByRole('listitem')).toHaveTextContent(/^Bestellannahme\+43 1 555$/)
  })
})

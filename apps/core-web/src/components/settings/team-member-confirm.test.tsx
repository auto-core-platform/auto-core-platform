import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { TenantMember } from '@/api/tenant-members'
import de from '../../../../../locales/de/settings.json'
import { MemberRoleField } from './team-member-confirm'

const texts = de.team.sheet

const customOnly = {
  id: 'm-1',
  email: 'rosa@autocore.test',
  role: 'TECH',
  isActive: true,
  assignedRoles: [{ name: 'Wareneingang', systemKey: null }],
} as TenantMember

afterEach(cleanup)

describe('MemberRoleField with custom roles', () => {
  it('treats a further role of an owner as one that a replacement removes', () => {
    render(
      <MemberRoleField
        member={{ ...customOnly, role: 'OWNER', assignedRoles: [{ name: 'Verkauf', systemKey: 'SALES' }] }}
        access={{ locked: false, lockReason: null }}
        callerRole='OWNER'
        isPending={false}
        onRoleChange={vi.fn()}
      />,
    )
    expect(screen.getByRole('combobox', { name: texts.roleAria })).toHaveTextContent(texts.roleChange.choose)
  })

  it('replaces them with the stored role too and names what is removed', async () => {
    const onRoleChange = vi.fn()
    render(
      <MemberRoleField
        member={customOnly}
        access={{ locked: false, lockReason: null }}
        callerRole='ADMIN'
        isPending={false}
        onRoleChange={onRoleChange}
      />,
    )
    const select = screen.getByRole('combobox', { name: texts.roleAria })
    expect(select).toHaveTextContent(texts.roleChange.choose)

    fireEvent.keyDown(select, { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('option', { name: 'Mechaniker' }))
    fireEvent.click(screen.getByRole('button', { name: texts.saveRole }))

    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      'Wareneingang wird durch Mechaniker ersetzt. Alle anderen Rollen entfallen.',
    )
    fireEvent.click(screen.getByRole('button', { name: texts.roleChange.confirm }))
    expect(onRoleChange).toHaveBeenCalledWith('TECH', true)
  })
})

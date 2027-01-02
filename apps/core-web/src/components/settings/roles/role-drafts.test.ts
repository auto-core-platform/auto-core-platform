import { describe, expect, it } from 'vitest'

import permissionLabels from '@/access/permission-labels.generated.json'
import { AREA_OF_PREFIX, groupByArea } from './permission-areas'
import { rebaseRoleDraft } from './role-draft'
import { rebaseSelection, toggleRole, toggleSite } from './member-role-draft'

const draft = (name: string, ...ids: string[]) => ({ name, permissionIds: new Set(ids) })

describe('role drafts', () => {
  it('puts every catalogue identifier into a named area', () => {
    const prefixes = new Set(Object.keys(permissionLabels).map((id) => id.split('.')[0]))
    expect([...prefixes].filter((prefix) => !AREA_OF_PREFIX[prefix])).toEqual([])
    const grouped = groupByArea(Object.keys(permissionLabels), 'de').flatMap((group) => group.ids)
    expect(grouped).toHaveLength(Object.keys(permissionLabels).length)
  })

  it('rebases only what the user changed, and a value changed back counts as unchanged', () => {
    const base = draft('Lager', 'stock.read', 'stock.count')
    const edited = draft('Lager', 'stock.read', 'stock.receive')
    const other = draft('Lager neu', 'stock.read', 'stock.count', 'stock.adjust')
    const rebased = rebaseRoleDraft(base, edited, other)
    expect(rebased.name).toBe('Lager neu')
    expect([...rebased.permissionIds].sort()).toEqual(['stock.adjust', 'stock.read', 'stock.receive'])
    expect(rebaseSelection(new Set(['a|']), new Set(['a|']), new Set(['b|']))).toEqual(new Set(['b|']))
  })

  it('never widens a site role to all sites when the last site is removed', () => {
    const oneSite = toggleSite(toggleRole(new Set(), 'r', true), 'r', 's-1', true)
    expect([...oneSite]).toEqual(['r|s-1'])
    expect([...toggleSite(oneSite, 'r', 's-1', false)]).toEqual([])
    expect([...toggleSite(oneSite, 'r', null, true)]).toEqual(['r|'])
  })
})

import { describe, expect, it } from 'vitest'
import type { LocationType, StorageLocation } from '@/api/locations'
import { allowedParentTypes, parentRequired, selectableParents } from './location-parent-rules'

const loc = (id: string, type: LocationType, is_active = true): StorageLocation => ({ id, name: id, code: id, type, is_active })
const ALL = [loc('wh', 'warehouse'), loc('ai', 'aisle'), loc('sh', 'shelf'), loc('bi', 'bin'), loc('wh-off', 'warehouse', false)]

describe('location parent rules', () => {
    it('offers only warehouses for a tote', () => {
        expect(selectableParents('staging_tote', ALL).map(l => l.id)).toEqual(['wh'])
    })

    it('never offers a bin or the same-level type as parent of a bin', () => {
        expect(selectableParents('bin', ALL).map(l => l.id)).toEqual(['wh', 'ai', 'sh'])
    })

    it('offers nothing for a warehouse and requires no parent', () => {
        expect(selectableParents('warehouse', ALL)).toEqual([])
        expect(parentRequired('warehouse')).toBe(false)
    })

    it('requires a parent for every other type', () => {
        expect(parentRequired('shelf')).toBe(true)
        expect(allowedParentTypes('shelf')).toEqual(['aisle', 'warehouse'])
    })
})

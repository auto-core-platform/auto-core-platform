import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { Access } from '@/access/access'
import type { CustomFieldDefinition } from '@/api/custom-fields'
import { useCustomFieldList } from './use-custom-field-list'

const definition = (key: string, show: boolean): CustomFieldDefinition => ({
  id: key,
  entity: 'VEHICLE',
  key,
  label: key,
  type: 'TEXT',
  print_on_invoice: false,
  label_en: null,
  option_labels_en: null,
  version: 1,
  options: null,
  purpose: 'x',
  personal_data: false,
  retention_class: 'PARENT_OBJECT',
  archived: false,
  searchable: false,
  show_as_column: show,
  reserved_key: false,
  sort_order: 0,
  createdAt: '2026-11-24T00:00:00.000Z',
  updatedAt: '2026-11-24T00:00:00.000Z',
})

const mocks = vi.hoisted(() => ({ access: null as unknown as Access, definitions: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => mocks.access }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { customFieldsEnabled: true } }) }))
vi.mock('@/api/custom-fields', () => ({
  useCustomFieldDefinitions: (...args: unknown[]) => {
    mocks.definitions(...args)
    return { data: [definition('schluessel', true), definition('notiz', false)] }
  },
}))
vi.mock('@/hooks/use-data-table-url', () => ({
  useDataTableUrl: () => ({ searchParams: new URLSearchParams(), updateSearch: vi.fn() }),
}))

describe('useCustomFieldList columns (AUT-2191)', () => {
  beforeEach(() => {
    mocks.access = accessForRole('OWNER')
    mocks.definitions.mockClear()
  })

  it('shows a column by default only when the field is set to show_as_column', () => {
    const { result } = renderHook(() => useCustomFieldList('VEHICLE'))
    const hidden = Object.fromEntries(
      result.current.columns.map((column) => [column.id, (column.meta as { defaultHidden: boolean }).defaultHidden]),
    )
    expect(hidden).toEqual({ 'cf.schluessel': false, 'cf.notiz': true })
  })

  it('adds no columns and does not enable the definitions request for ACCOUNTING (AUT-2748)', () => {
    mocks.access = accessForRole('ACCOUNTING')
    const { result } = renderHook(() => useCustomFieldList('CUSTOMER'))
    expect(result.current.columns).toEqual([])
    expect(mocks.definitions).toHaveBeenCalledWith('CUSTOMER', { enabled: false })
  })
})

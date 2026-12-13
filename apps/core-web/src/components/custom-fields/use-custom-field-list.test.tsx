import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { CustomFieldDefinition } from '@/api/custom-fields'
import { useCustomFieldList } from './use-custom-field-list'

const definition = (key: string, show: boolean): CustomFieldDefinition => ({
  id: key,
  entity: 'VEHICLE',
  key,
  label: key,
  type: 'TEXT',
  options: null,
  purpose: 'x',
  personal_data: false,
  retention_class: 'PARENT_OBJECT',
  archived: false,
  searchable: false,
  show_as_column: show,
  sort_order: 0,
  createdAt: '2026-11-24T00:00:00.000Z',
  updatedAt: '2026-11-24T00:00:00.000Z',
})

vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { customFieldsEnabled: true } }) }))
vi.mock('@/api/custom-fields', () => ({
  useCustomFieldDefinitions: () => ({ data: [definition('schluessel', true), definition('notiz', false)] }),
}))
vi.mock('@/hooks/use-data-table-url', () => ({
  useDataTableUrl: () => ({ searchParams: new URLSearchParams(), updateSearch: vi.fn() }),
}))

describe('useCustomFieldList columns (AUT-2191)', () => {
  it('shows a column by default only when the field is set to show_as_column', () => {
    const { result } = renderHook(() => useCustomFieldList('VEHICLE'))
    const hidden = Object.fromEntries(
      result.current.columns.map((column) => [column.id, (column.meta as { defaultHidden: boolean }).defaultHidden]),
    )
    expect(hidden).toEqual({ 'cf.schluessel': false, 'cf.notiz': true })
  })
})

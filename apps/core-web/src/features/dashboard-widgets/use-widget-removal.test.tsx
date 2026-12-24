import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { registerGermanUiForTests } from '@/test/german-ui'
import type { DashboardWidget } from './types'
import { useWidgetRemoval } from './use-widget-removal'

registerGermanUiForTests()

vi.mock('@/features/actions/use-action-access', () => ({ useActionAccess: () => ({}) }))
vi.mock('@/features/actions/use-current-record-actions', () => ({ usePublishPageActions: () => undefined }))
vi.mock('./use-remove-widget-with-undo', () => ({ useRemoveWidgetWithUndo: () => () => undefined }))

const widget = (name: string, sourceKey: string): DashboardWidget => ({
  id: name,
  name,
  sourceKey,
  sourceLabel: name,
  href: '/x',
  displayType: 'metric',
  createdAt: '2026-10-01T00:00:00.000Z',
})

describe('useWidgetRemoval', () => {
  it('WHEN finance cards without a widget source are on screen THEN Cmd+K lists their translated titles', () => {
    const widgets = [widget('bankOpenLines', 'bank-lines'), widget('dunningDue', 'dunning-due')]
    const { result } = renderHook(() => useWidgetRemoval(widgets, {}))
    expect(result.current.record.lines.map((line) => line.label)).toEqual(['Offene Bankzeilen', 'Mahnungen fällig'])
  })
})

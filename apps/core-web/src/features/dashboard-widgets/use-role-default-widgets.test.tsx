import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { useRoleDefaultWidgets } from './use-role-default-widgets'
import type { DashboardWidget } from './types'

const STORAGE_KEY = 'acp:dashboard-widgets:user-1'
const access = accessForRole('SALES')
const widget = { id: 'w1', name: 'x', sourceKey: 'vehicles', sourceLabel: 'x', href: '/vehicles', displayType: 'list', createdAt: '2026-12-01T00:00:00Z' } as DashboardWidget

function setup(overrides: Partial<Parameters<typeof useRoleDefaultWidgets>[0]> = {}) {
  const addWidget = vi.fn()
  const offerDefaults = vi.fn()
  renderHook(() =>
    useRoleDefaultWidgets({ access, widgets: [], storageKey: STORAGE_KEY, addWidget, defaultsOffered: false, offerDefaults, ...overrides }),
  )
  return { addWidget, offerDefaults }
}

describe('useRoleDefaultWidgets', () => {
  beforeEach(() => window.localStorage.clear())

  it('WHEN the server has not recorded an offer THEN the templates are offered once, in template order (AUT-2339)', () => {
    const { offerDefaults, addWidget } = setup()
    expect(offerDefaults).toHaveBeenCalledTimes(1)
    const names = offerDefaults.mock.calls[0][0].map((template: { templateKey: string }) => template.templateKey)
    expect(names.slice(0, 6)).toEqual(['workshopToday', 'workshopReady', 'workshopPickupToday', 'workshopEstimatePending', 'workshopWaiting', 'workshopOverdue'])
    expect(addWidget).not.toHaveBeenCalled()
  })

  it('WHEN the member is a parts clerk THEN the parts template is offered (AUT-2861)', () => {
    const { offerDefaults } = setup({ employeeRole: 'PARTS_CLERK' })
    expect(offerDefaults.mock.calls[0][0].map((template: { templateKey: string }) => template.templateKey)).toEqual(['partsShortages', 'purchaseOrdersOverdue', 'pickingToday', 'stockTransfersOpen'])
  })

  it('WHEN a parts clerk already has an edited dashboard THEN it stays unchanged (AUT-2861)', () => {
    const { offerDefaults, addWidget } = setup({ employeeRole: 'PARTS_CLERK', widgets: [widget] })
    expect(offerDefaults).toHaveBeenCalledWith([])
    expect(addWidget).not.toHaveBeenCalled()
  })

  it('WHEN the server recorded the offer (emptied on purpose, new device) THEN nothing is offered', () => {
    const { offerDefaults, addWidget } = setup({ defaultsOffered: true })
    expect(offerDefaults).not.toHaveBeenCalled()
    expect(addWidget).not.toHaveBeenCalled()
  })

  it('WHEN the list is still loading or failed THEN nothing is offered yet', () => {
    expect(setup({ isLoading: true }).offerDefaults).not.toHaveBeenCalled()
    expect(setup({ isError: true }).offerDefaults).not.toHaveBeenCalled()
  })

  it('WHEN the user already has widgets THEN only the offer is recorded, no template is created', () => {
    const { offerDefaults } = setup({ widgets: [widget] })
    expect(offerDefaults).toHaveBeenCalledWith([])
  })

  it('WHEN this browser offered them before the server remembered it THEN only the offer is recorded', () => {
    window.localStorage.setItem(`${STORAGE_KEY}:defaults`, '1')
    expect(setup().offerDefaults).toHaveBeenCalledWith([])
  })

  it('WHEN pre-server widgets of this browser wait for the import THEN only the offer is recorded', () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([widget]))
    expect(setup().offerDefaults).toHaveBeenCalledWith([])
  })

  it('WHEN this browser was told the server refuses the offer (read-only session) THEN it does not ask again', () => {
    window.localStorage.setItem(`${STORAGE_KEY}:defaults-rejected`, '1')
    expect(setup().offerDefaults).not.toHaveBeenCalled()
  })
})

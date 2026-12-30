import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { PlatformTenant } from '@/api/platform-tenants'
import dePlatform from '../../../../../locales/de/platform.json'
import { TenantFeaturesSection } from './TenantFeaturesSection'

const F = dePlatform.tenants.features
const tenant = {
  id: 't1',
  name: 'North Branch',
  customFieldsEnabled: false,
  publicApiWriteEnabled: true,
  counterCollectiveBillingEnabled: false,
} as PlatformTenant

describe('TenantFeaturesSection', () => {
  it('names the dialog after the direction of the change', () => {
    render(<TenantFeaturesSection tenant={tenant} isPending={false} onConfirm={vi.fn()} />)

    fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(F.customFieldsEnabled.label) }))
    expect(screen.getByRole('dialog', { name: F.enableTitle.replace('{{feature}}', F.customFieldsEnabled.label) })).toBeInTheDocument()
  })

  it('keeps the dialog open when the update is rejected', async () => {
    const onConfirm = vi.fn().mockResolvedValue(false)
    render(<TenantFeaturesSection tenant={tenant} isPending={false} onConfirm={onConfirm} />)

    fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(F.publicApiWriteEnabled.label) }))
    fireEvent.click(screen.getByRole('button', { name: F.confirm }))
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith('publicApiWriteEnabled', false))
    expect(screen.getByRole('dialog', { name: F.disableTitle.replace('{{feature}}', F.publicApiWriteEnabled.label) })).toBeInTheDocument()
  })

  it('switches the counter collective invoice on after the confirmation (AUT-4526)', async () => {
    const onConfirm = vi.fn().mockResolvedValue(true)
    render(<TenantFeaturesSection tenant={tenant} isPending={false} onConfirm={onConfirm} />)

    fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(F.counterCollectiveBillingEnabled.label) }))
    expect(onConfirm).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: F.confirm }))

    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith('counterCollectiveBillingEnabled', true))
  })

  it('disables the switches while an update is pending', () => {
    render(<TenantFeaturesSection tenant={tenant} isPending onConfirm={vi.fn()} />)

    expect(screen.getByRole('checkbox', { name: new RegExp(F.customFieldsEnabled.label) })).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: new RegExp(F.publicApiWriteEnabled.label) })).toBeDisabled()
  })
})

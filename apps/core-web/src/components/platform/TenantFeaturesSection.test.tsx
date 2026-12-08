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
} as PlatformTenant

describe('TenantFeaturesSection', () => {
  it('shows current state and confirms before sending a single-feature change', async () => {
    const onConfirm = vi.fn().mockResolvedValue(true)
    render(<TenantFeaturesSection tenant={tenant} isPending={false} onConfirm={onConfirm} />)

    expect(screen.getByRole('checkbox', { name: F.customFieldsEnabled.label })).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByRole('checkbox', { name: F.publicApiWriteEnabled.label })).toHaveAttribute('aria-checked', 'true')

    fireEvent.click(screen.getByRole('checkbox', { name: F.customFieldsEnabled.label }))
    expect(onConfirm).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: F.confirm }))
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith('customFieldsEnabled', true))
  })

  it('does not send anything when the confirmation is cancelled', () => {
    const onConfirm = vi.fn()
    render(<TenantFeaturesSection tenant={tenant} isPending={false} onConfirm={onConfirm} />)

    fireEvent.click(screen.getByRole('checkbox', { name: F.publicApiWriteEnabled.label }))
    fireEvent.click(screen.getByRole('button', { name: dePlatform.tenants.statusDialog.cancel }))
    expect(onConfirm).not.toHaveBeenCalled()
  })
})

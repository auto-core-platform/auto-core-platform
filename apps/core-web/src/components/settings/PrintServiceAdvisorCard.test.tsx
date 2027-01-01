import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as siteApi from '@/api/site-admin'
import { initI18n } from '@/lib/i18n'
import { PrintServiceAdvisorCard } from './PrintServiceAdvisorCard'

vi.mock('@/api/site-admin')

const entity = (print_service_advisor: boolean) =>
  ({ id: 'le-1', print_service_advisor }) as unknown as siteApi.LegalEntityRecord
const mutateAsync = vi.fn()

describe('PrintServiceAdvisorCard (AUT-4906)', () => {
  beforeEach(async () => {
    await initI18n()
    mutateAsync.mockReset()
    vi.mocked(siteApi.useUpdateLegalEntity).mockReturnValue({ mutateAsync, isPending: false } as never)
  })
  afterEach(cleanup)

  it.each([true, false])('saves the switch of the company when it is set to %s', async (next) => {
    const saved = entity(next)
    mutateAsync.mockResolvedValue(saved)
    const onSaved = vi.fn()
    render(<PrintServiceAdvisorCard entity={entity(!next)} onSaved={onSaved} />)

    const box = screen.getByRole('checkbox')
    expect(box).toHaveAttribute('aria-checked', String(!next))
    fireEvent.click(box)

    expect(mutateAsync).toHaveBeenCalledWith({ id: 'le-1', printServiceAdvisor: next })
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved))
  })
})

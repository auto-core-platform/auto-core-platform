import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useMySites, useSetActiveSite } from '@/api/sites'
import { accessForRole } from '@/access/test-access'
import { SwitchSiteButton } from './ApprovalsTab.switchSite'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('OWNER') }))
vi.mock('@/api/sites', () => ({ useMySites: vi.fn(), useSetActiveSite: vi.fn() }))

const mutate = vi.fn()
const setup = (sites: Array<{ id: string }> | undefined, isPending = false) => {
  vi.mocked(useMySites).mockReturnValue({ data: sites } as unknown as ReturnType<typeof useMySites>)
  vi.mocked(useSetActiveSite).mockReturnValue({ mutate, isPending } as unknown as ReturnType<typeof useSetActiveSite>)
  return render(<SwitchSiteButton siteId="site-graz" siteName="Graz" proposalId="p1" />)
}

describe('SwitchSiteButton (AUT-2324)', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(cleanup)

  it('WHEN the order site is authorized THEN one click switches to that site', () => {
    setup([{ id: 'site-graz' }])
    const button = screen.getByTestId('switch-site-btn-p1')
    expect(button).toHaveTextContent('Zu „Graz“ wechseln')
    fireEvent.click(button)
    expect(mutate).toHaveBeenCalledWith('site-graz', expect.any(Object))
  })

  it('WHEN the site is not authorized or sites are still loading THEN no button shows', () => {
    setup([{ id: 'site-wien' }])
    expect(screen.queryByTestId('switch-site-btn-p1')).not.toBeInTheDocument()
    cleanup()
    setup(undefined)
    expect(screen.queryByTestId('switch-site-btn-p1')).not.toBeInTheDocument()
  })

  it('WHEN the switch fails THEN an error toast shows', () => {
    mutate.mockImplementation((_id: string, options: { onError: (e: unknown) => void }) => options.onError(new Error('x')))
    setup([{ id: 'site-graz' }])
    fireEvent.click(screen.getByTestId('switch-site-btn-p1'))
    expect(toast.error).toHaveBeenCalledWith(expect.any(String))
  })

  it('WHEN the switch is running THEN the button is disabled', () => {
    setup([{ id: 'site-graz' }], true)
    expect(screen.getByTestId('switch-site-btn-p1')).toBeDisabled()
  })
})

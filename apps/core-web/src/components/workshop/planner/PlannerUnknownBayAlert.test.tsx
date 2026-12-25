import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as authSessionApi from '@/api/auth-session'
import * as sitesApi from '@/api/sites'
import { deWorkshop } from '@/test/de-workshop'
import { PlannerUnknownBayAlert } from './PlannerUnknownBayAlert'

vi.mock('@/api/auth-session', () => ({ useAuthSession: vi.fn() }))
vi.mock('@/api/sites', () => ({ useMySites: vi.fn() }))

const copy = deWorkshop.planner.createSheet

function mockSites(activeSiteId: string | null) {
  vi.mocked(authSessionApi.useAuthSession).mockReturnValue({
    data: { activeSiteId },
  } as unknown as ReturnType<typeof authSessionApi.useAuthSession>)
  vi.mocked(sitesApi.useMySites).mockReturnValue({
    data: [{ id: 'site-wien', name: 'Wien Workshop', code: 'WIEN' }],
  } as unknown as ReturnType<typeof sitesApi.useMySites>)
}

describe('PlannerUnknownBayAlert', () => {
  afterEach(cleanup)

  it('names the active site', () => {
    mockSites('site-wien')
    render(<PlannerUnknownBayAlert />)

    expect(screen.getByRole('alert')).toHaveTextContent(copy.unknownBayDescription.replace('{{site}}', 'Wien Workshop'))
  })

  it('stays understandable while the site name is not known', () => {
    mockSites(null)
    render(<PlannerUnknownBayAlert />)

    expect(screen.getByRole('alert')).toHaveTextContent(copy.unknownBayDescriptionNoSite)
  })
})

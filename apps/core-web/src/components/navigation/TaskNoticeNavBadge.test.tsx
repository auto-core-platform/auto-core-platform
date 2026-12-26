import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { registerGermanUiForTests } from '@/test/german-ui'
import { TaskNoticeNavBadge } from './TaskNoticeNavBadge'

const mocks = vi.hoisted(() => ({ activeSiteId: 's-1' as string | null, notices: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('SALES') }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeSiteId: mocks.activeSiteId } }) }))
vi.mock('@/api/staff-tasks', () => ({
  useStaffTaskNotices: (enabled: boolean) => {
    mocks.notices(enabled)
    return { data: enabled ? { unread: 2 } : undefined }
  },
}))

registerGermanUiForTests()
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  mocks.activeSiteId = 's-1'
})

describe('TaskNoticeNavBadge', () => {
  it('WHEN there are unread assignments THEN their count is shown', () => {
    render(<TaskNoticeNavBadge />)
    expect(screen.getByTestId('staff-task-notice-count')).toHaveTextContent('2')
  })

  it('WHEN the session has no active site THEN nothing is requested', () => {
    mocks.activeSiteId = null
    render(<TaskNoticeNavBadge />)
    expect(mocks.notices).toHaveBeenCalledWith(false)
    expect(screen.queryByTestId('staff-task-notice-count')).not.toBeInTheDocument()
  })
})

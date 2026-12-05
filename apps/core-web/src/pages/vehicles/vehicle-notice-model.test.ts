import { describe, expect, it } from 'vitest'
import { canAddNoticeTask, isEditableNotice, selectIntakeNotices } from './vehicle-notice-model'

const open = (type: 'CAMPAIGN' | 'RECALL' | 'REMARK' | 'WARNING' | 'SERVICE_DUE') => ({ type, status: 'OPEN' as const })

describe('vehicle notice model', () => {
  it('shows open campaigns, recalls and warnings at intake, not remarks, service schedules or resolved notices', () => {
    const notices = [
      open('CAMPAIGN'),
      open('RECALL'),
      open('WARNING'),
      open('REMARK'),
      open('SERVICE_DUE'),
      { type: 'CAMPAIGN' as const, status: 'DONE' as const },
    ]

    expect(selectIntakeNotices(notices).map((notice) => notice.type)).toEqual(['CAMPAIGN', 'RECALL', 'WARNING'])
  })

  it('offers the campaign task for open campaigns and recalls only', () => {
    expect(canAddNoticeTask(open('CAMPAIGN'))).toBe(true)
    expect(canAddNoticeTask(open('RECALL'))).toBe(true)
    expect(canAddNoticeTask(open('WARNING'))).toBe(false)
    expect(canAddNoticeTask({ type: 'RECALL', status: 'DONE' })).toBe(false)
  })

  it('lets users edit open remarks and warnings only', () => {
    expect(isEditableNotice(open('REMARK'))).toBe(true)
    expect(isEditableNotice(open('WARNING'))).toBe(true)
    expect(isEditableNotice(open('CAMPAIGN'))).toBe(false)
    expect(isEditableNotice({ type: 'REMARK', status: 'DISMISSED' })).toBe(false)
  })
})

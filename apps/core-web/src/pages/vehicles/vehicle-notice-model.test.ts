import { describe, expect, it } from 'vitest'
import { canAddNoticeTask, isEditableNotice, selectIntakeNotices, selectOpenRecalls } from './vehicle-notice-model'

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

  it.each([
    ['CAMPAIGN', 'OPEN', true],
    ['RECALL', 'OPEN', true],
    ['WARNING', 'OPEN', false],
    ['REMARK', 'OPEN', false],
    ['RECALL', 'DONE', false],
  ] as const)('%s (%s) counts as an open recall: %s', (type, status, expected) => {
    expect(selectOpenRecalls([{ type, status }])).toHaveLength(expected ? 1 : 0)
  })
})

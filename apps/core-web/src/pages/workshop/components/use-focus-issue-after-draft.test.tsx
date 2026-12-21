import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useFocusIssueAfterDraft } from './use-focus-issue-after-draft'

function Probe({ visible, pending }: { visible: boolean; pending: boolean }) {
  const ref = useFocusIssueAfterDraft({ issueVisible: visible, createDraftPending: pending, retryKey: '' })
  return (
    <div ref={ref}>
      <button type='button'>Other</button>
      {visible && (
        <button type='button' data-action-id='workOrder.issueInvoice'>
          Issue
        </button>
      )}
    </div>
  )
}

describe('useFocusIssueAfterDraft (AUT-2614)', () => {
  it('focuses the issue button once it appears after a draft was created', () => {
    const { rerender, getByText } = render(<Probe visible={false} pending />)
    rerender(<Probe visible pending={false} />)
    expect(document.activeElement).toBe(getByText('Issue'))
  })

  it('does not steal focus on a page that already shows the issue button', () => {
    const { getByText } = render(<Probe visible pending={false} />)
    expect(document.activeElement).not.toBe(getByText('Issue'))
  })

  it('keeps focus the user moved to another control', () => {
    const { rerender, getByText } = render(<Probe visible={false} pending />)
    getByText('Other').focus()
    rerender(<Probe visible pending={false} />)
    expect(document.activeElement).toBe(getByText('Other'))
  })
})

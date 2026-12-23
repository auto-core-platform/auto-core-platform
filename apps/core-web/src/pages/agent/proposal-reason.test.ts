import { describe, expect, it } from 'vitest'
import type { TFunction } from 'i18next'

import type { AgentProposal } from '@/api/agent-proposals'
import { storedReason, type ReasonLocalizer } from './proposal-reason'

const t = ((key: string, options?: { ref: string }) =>
  options ? `${key}:${options.ref}` : key) as unknown as TFunction<'agent'>
const localize: ReasonLocalizer = (code) => (code === 'KNOWN' ? 'Klartext' : null)

const proposal = (status: AgentProposal['status'], code: string | null) =>
  ({ id: '1234abcd-0000', status, reason: 'Invalid `prisma.x()` invocation', reason_code: code }) as AgentProposal

describe('storedReason (AUT-2793)', () => {
  it('names a known reason of a failed proposal', () => {
    expect(storedReason(proposal('FAILED', 'KNOWN'), t, localize)).toBe('Klartext')
  })

  it('gives an unknown failure the fallback with a reference, not the server text', () => {
    expect(storedReason(proposal('FAILED', null), t, localize)).toBe('approvals.reasons.unknown:1234abcd')
  })

  it('shows nothing for a pending proposal without a known reason or for other states', () => {
    expect(storedReason(proposal('PENDING', null), t, localize)).toBeNull()
    expect(storedReason(proposal('EXECUTED', 'KNOWN'), t, localize)).toBeNull()
  })
})

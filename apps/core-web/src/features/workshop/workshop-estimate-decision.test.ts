import { formatDateTime } from '@/lib/format'
import { describe, expect, it, beforeAll } from 'vitest'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import {
  buildDecisionBody,
  counterProofOf,
  counterState,
  describeApproval,
  estimateBadgeLabel,
  estimateStatusTone,
  formatEstimateMoney,
  isCounterChannel,
  isCustomerNameValid,
  isNoteAcceptable,
  isRecordableNote,
  decisionBlocker,
  formatGrossAmountInput,
  isSameGrossAmount,
  overrunNoticeBlocker,
  messageForErrorCode,
  normalizeGrossAmount,
  overrunNoticeErrorMessages,
  recordDecisionErrorMessages,
  reactionOptionsFor,
} from './workshop-estimate-decision'

const approval = (overrides: Partial<Parameters<typeof describeApproval>[0]>) => ({
  id: 'a1',
  channel: 'PHONE' as const,
  decision: 'APPROVED' as const,
  decided_at: '2026-10-12T08:00:00.000Z',
  amount_quoted_gross: '192.00',
  customer_reaction: null,
  note: null,
  recorded_by_user_id: 'user-1',
  decline_reason: null,
  decline_comment: null,
  recorded_by_name: 'Anna Berger',
  recorded_at: '2026-10-12T08:00:00.400Z',
  customer_name: null,
  without_send: false,
  ...overrides,
})

beforeAll(async () => {
  await ensureNamespaceLoaded('workshop')
})

describe('normalizeGrossAmount', () => {
  it.each([
    ['192.00', '192.00'],
    [' 192,00 ', '192.00'],
    ['192', '192.00'],
    ['192.5', '192.50'],
    ['1.920,00', '1920.00'],
    ['1.200', '1200.00'],
  ])('reads %j like the line editor does, as %s (AUT-3881)', (raw, amount) => {
    expect(normalizeGrossAmount(raw)).toBe(amount)
  })

  it.each(['', '-5', '12,345', '1234.500', 'abc'])('rejects %j', (raw) => {
    expect(normalizeGrossAmount(raw)).toBeNull()
  })
})

describe('formatGrossAmountInput (AUT-3881)', () => {
  it('prefills with a decimal comma and no thousands dot', () => {
    expect(formatGrossAmountInput('323.88')).toBe('323,88')
    expect(formatGrossAmountInput('1611.8')).toBe('1611,80')
    expect(formatGrossAmountInput(null)).toBe('')
  })
})

describe('estimate dialog blockers (AUT-3881)', () => {
  const decision = { decision: 'APPROVED', channel: 'PHONE', amountMatches: true, note: 'Telefonisch', noteOptional: false, counterUsable: true } as const
  const notice = { channel: 'PHONE', reaction: 'AGREED', amountMatches: true, note: 'Telefonisch' } as const

  it('names the first thing that keeps the decision from being saved', () => {
    expect(decisionBlocker(decision)).toBeNull()
    expect(decisionBlocker({ ...decision, decision: '' })).toBe('decision')
    expect(decisionBlocker({ ...decision, channel: '' })).toBe('channel')
    expect(decisionBlocker({ ...decision, amountMatches: false })).toBe('amount')
    expect(decisionBlocker({ ...decision, counterUsable: false })).toBe('counter')
    expect(decisionBlocker({ ...decision, note: '' })).toBe('noteMissing')
    expect(decisionBlocker({ ...decision, note: 'x'.repeat(501) })).toBe('noteTooLong')
  })

  it('names the first thing that keeps the notice from being saved', () => {
    expect(overrunNoticeBlocker(notice)).toBeNull()
    expect(overrunNoticeBlocker({ ...notice, channel: '' })).toBe('channel')
    expect(overrunNoticeBlocker({ ...notice, reaction: '' })).toBe('reaction')
    expect(overrunNoticeBlocker({ ...notice, amountMatches: false })).toBe('amount')
    expect(overrunNoticeBlocker({ ...notice, note: 'ab' })).toBe('noteMissing')
  })
})

describe('isSameGrossAmount', () => {
  it('compares to the cent and treats a missing total as different', () => {
    expect(isSameGrossAmount('192.00', '192.00')).toBe(true)
    expect(isSameGrossAmount('192.00', '192.01')).toBe(false)
    expect(isSameGrossAmount('192.00', null)).toBe(false)
  })
})

describe('isRecordableNote', () => {
  it('needs three to five hundred characters after trimming', () => {
    expect(isRecordableNote('  ok ')).toBe(false)
    expect(isRecordableNote('abc')).toBe(true)
    expect(isRecordableNote('x'.repeat(501))).toBe(false)
  })
})

describe('describeApproval (AUT-3895)', () => {
  const at = formatDateTime('2026-10-12T08:00:00.000Z')

  it('names customer, amount and recorder of a phone approval that was never sent', () => {
    expect(describeApproval(approval({ without_send: true, customer_name: 'Erika Muster', amount_quoted_gross: '216.00' }))).toBe(
      `Telefonisch freigegeben am ${at} von Erika Muster · ${formatEstimateMoney('216.00')} · aufgenommen von Anna Berger · nicht versendet`,
    )
  })

  it('names the customer and the time of a link decision, never as digitally signed', () => {
    const text = describeApproval(approval({ channel: 'LINK', customer_name: 'Lena Moser', recorded_by_name: null }))
    expect(text).toBe(`Online freigegeben am ${at} von Lena Moser`)
    expect(text).not.toMatch(/signiert/i)
    expect(describeApproval(approval({ channel: 'LINK', decision: 'DECLINED', recorded_by_name: null }))).toBe(
      `Online abgelehnt am ${at}`,
    )
  })

  it('names channel, decision time and recorder of an advisor decision', () => {
    expect(describeApproval(approval({ channel: 'PHONE' }))).toBe(
      `Telefonisch freigegeben am ${at} · aufgenommen von Anna Berger`,
    )
    expect(describeApproval(approval({ channel: 'EMAIL', decision: 'DECLINED' }))).toBe(
      `Per E-Mail abgelehnt am ${at} · aufgenommen von Anna Berger`,
    )
    expect(describeApproval(approval({ channel: 'IN_PERSON', customer_name: 'Lena Moser' }))).toBe(
      `Persönlich freigegeben am ${at} von Lena Moser · aufgenommen von Anna Berger`,
    )
  })

  it('shows the recording time apart from the decision time when entered later', () => {
    const recorded_at = '2026-10-12T09:40:00.000Z'
    expect(describeApproval(approval({ recorded_at }))).toBe(
      `Telefonisch freigegeben am ${at} · aufgenommen am ${formatDateTime(recorded_at)} von Anna Berger`,
    )
    expect(describeApproval(approval({ recorded_at, recorded_by_name: null }))).toBe(
      `Telefonisch freigegeben am ${at} · aufgenommen am ${formatDateTime(recorded_at)}`,
    )
  })

  it('leaves the recorder out when nobody is known', () => {
    expect(describeApproval(approval({ recorded_by_name: null }))).toBe(`Telefonisch freigegeben am ${at}`)
  })
})

describe('estimateBadgeLabel', () => {
  it('shows the customer side of a sent estimate and its final state', () => {
    expect(estimateBadgeLabel('SENT')).toBe('Kunde ausstehend')
    expect(estimateBadgeLabel('APPROVED')).toBe('Freigegeben')
    expect(estimateBadgeLabel('SUPERSEDED')).toBe('Ersetzt')
  })
})

describe('estimateStatusTone', () => {
  it('lets only an expired estimate stand out', () => {
    expect(estimateStatusTone('EXPIRED')).toBe('ESTIMATE_EXPIRED')
    expect(estimateStatusTone('SENT')).toBe('SENT')
    expect(estimateStatusTone('DECLINED')).toBe('DECLINED')
  })
})

describe('reactionOptionsFor', () => {
  it('offers only the reactions that fit an approval', () => {
    expect(reactionOptionsFor('APPROVED').map((option) => option.value)).toEqual(['AGREED', 'QUESTIONED'])
  })

  it('offers only the reactions that fit a refusal', () => {
    expect(reactionOptionsFor('DECLINED').map((option) => option.value)).toEqual([
      'DECLINED',
      'QUESTIONED',
      'CALLBACK_REQUESTED',
    ])
  })
})

describe('messageForErrorCode', () => {
  it('maps the codes of an unsendable version and of a reaction that does not fit the decision', () => {
    expect(messageForErrorCode(recordDecisionErrorMessages(), 'ESTIMATE_REACTION_MISMATCH', 'x')).toContain(
      'Reaktion',
    )
    expect(messageForErrorCode(recordDecisionErrorMessages(), 'ESTIMATE_VERSION_NOT_DECIDABLE', 'x')).toContain(
      'nicht vollständig gesendet',
    )
  })

  it('uses the safe German text for a known code and the fallback otherwise', () => {
    expect(messageForErrorCode(recordDecisionErrorMessages(), 'ESTIMATE_VERSION_SUPERSEDED', 'x')).toContain(
      'durch eine neuere ersetzt',
    )
    expect(messageForErrorCode(recordDecisionErrorMessages(), 'ESTIMATE_ORDER_CLOSED', 'x')).toContain(
      'storniert oder abgerechnet',
    )
    expect(messageForErrorCode(overrunNoticeErrorMessages(), 'UNKNOWN', 'Fallback')).toBe('Fallback')
    expect(messageForErrorCode(overrunNoticeErrorMessages(), undefined, 'Fallback')).toBe('Fallback')
  })
})

describe('counter confirmation on the device (AUT-1931)', () => {
  it('only the in-person channel has a counter confirmation', () => {
    expect(isCounterChannel('IN_PERSON')).toBe(true)
    expect(isCounterChannel('PHONE')).toBe(false)
    expect(isCounterChannel('')).toBe(false)
  })

  it('needs a customer name of two to a hundred and twenty characters', () => {
    expect(isCustomerNameValid(' A ')).toBe(false)
    expect(isCustomerNameValid('Al')).toBe(true)
    expect(isCustomerNameValid('x'.repeat(121))).toBe(false)
  })

  it('yields the proof for an in-person decision with name and confirmation, and trims the name', () => {
    expect(counterProofOf({ channel: 'IN_PERSON', name: '  Maria Muster ', confirmed: true })).toEqual({
      customer_name: 'Maria Muster',
      customer_confirmed: true,
    })
  })

  it('yields no proof without the confirmation, without a valid name or on another channel', () => {
    expect(counterProofOf({ channel: 'IN_PERSON', name: 'Maria Muster', confirmed: false })).toBeNull()
    expect(counterProofOf({ channel: 'IN_PERSON', name: 'M', confirmed: true })).toBeNull()
    expect(counterProofOf({ channel: 'PHONE', name: 'Maria Muster', confirmed: true })).toBeNull()
  })

  it('makes the note optional only with the proof, and still checks a note that is given', () => {
    expect(isNoteAcceptable('', false)).toBe(false)
    expect(isNoteAcceptable('', true)).toBe(true)
    expect(isNoteAcceptable('ab', true)).toBe(false)
    expect(isNoteAcceptable('Termin Montag', false)).toBe(true)
  })

  it('has texts for the new refusal codes', () => {
    const messages = recordDecisionErrorMessages()
    expect(messages.ESTIMATE_NOTE_REQUIRED).toBe('Bitte eine Notiz erfassen.')
    expect(messages.ESTIMATE_CUSTOMER_PROOF_INCOMPLETE).toBe('Name und Bestätigung des Kunden gehören zusammen.')
    expect(messages.ESTIMATE_CUSTOMER_PROOF_CHANNEL).toBe('Die Bestätigung am Gerät gibt es nur persönlich.')
  })
})

describe('counterState and buildDecisionBody', () => {
  it('is usable when nothing was started or the proof is complete, not when it is half done', () => {
    expect(counterState({ channel: 'IN_PERSON', name: '', confirmed: false }).usable).toBe(true)
    expect(counterState({ channel: 'IN_PERSON', name: 'Maria Muster', confirmed: false }).usable).toBe(false)
    const done = counterState({ channel: 'IN_PERSON', name: 'Maria Muster', confirmed: true })
    expect(done).toMatchObject({ usable: true, noteOptional: true })
    expect(counterState({ channel: 'PHONE', name: 'Maria Muster', confirmed: true }).usable).toBe(true)
  })

  it('leaves out an empty note, reaction and time, and carries the proof', () => {
    const proof = counterProofOf({ channel: 'IN_PERSON', name: 'Maria Muster', confirmed: true })
    expect(
      buildDecisionBody({
        decision: 'APPROVED',
        channel: 'IN_PERSON',
        amount: '216.00',
        note: ' ',
        reaction: '',
        decidedAt: '',
        proof,
      }),
    ).toEqual({
      decision: 'APPROVED',
      channel: 'IN_PERSON',
      amount_quoted_gross: '216.00',
      customer_name: 'Maria Muster',
      customer_confirmed: true,
    })
    const full = buildDecisionBody({
      decision: 'DECLINED',
      channel: 'PHONE',
      amount: '216.00',
      note: ' Nein ',
      reaction: 'DECLINED',
      decidedAt: '2026-10-12T09:00',
      proof: null,
    })
    expect(full).toMatchObject({ note: 'Nein', customer_reaction: 'DECLINED' })
    expect(full.decided_at).toMatch(/^2026-10-12T/)
  })
})

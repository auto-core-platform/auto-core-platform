import { useCallback, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Phone } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import { contactHref, hasPhoneDigits } from '@/components/contact/contact-href'
import { CustomerOtherPhones } from '@/components/customers/CustomerOtherPhones'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import {
  FindingMediaList,
  orderFindingsQuery,
  type WorkshopMechanicFinding,
} from '@/components/workshop/MechanicFindingAdvisorPanel'
import { MechanicFindingLines } from '@/components/workshop/MechanicFindingLines'
import { PhoneAnswerDialog } from '@/components/workshop/PhoneAnswerDialog'
import { RejectFindingDialog } from '@/components/workshop/RejectFindingDialog'
import { useAnswerFinding } from '@/components/workshop/useAnswerFinding'
import {
  createMechanicFindingAnswerActions,
  createMechanicFindingPhoneAction,
  type MechanicFindingPhoneContext,
  type MechanicFindingAnswerContext,
  type MechanicFindingAnswerRecord,
} from '@/features/actions/mechanic-finding-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { isWorkshopEstimateOrderOpen } from '@/features/workshop/workshop-estimate-permissions'
import { formatDateTime } from '@/lib/format/display'
import { parseFindingLines } from '@/lib/mechanic-finding-lines'
import { withFurtherPhones } from '@/lib/phone-digits'

export const ORDER_ESTIMATE_ANCHOR_ID = 'order-estimate'

function showEstimate() {
  document.getElementById(ORDER_ESTIMATE_ANCHOR_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

type BlockedKey = `openFindings.banner.${'closed' | 'taskGone' | 'taskDone' | 'linesBlocked'}`

/**
 * Why a finding cannot go into the estimate right now. The approval refuses a done or removed task: a finding without
 * lines stays open then, one with lines is closed as failed. So it is never offered; proposed lines are never dropped
 * silently.
 */
function acceptBlockedKey(finding: WorkshopMechanicFinding, order: WorkshopOrder, canEditLines: boolean): BlockedKey | null {
  if (!isWorkshopEstimateOrderOpen(order.status)) return 'openFindings.banner.closed'
  const task = order.tasks?.find((entry) => entry.id === finding.workshop_task_id)
  if (!task) return 'openFindings.banner.taskGone'
  if (task.status === 'DONE') return 'openFindings.banner.taskDone'
  if (parseFindingLines(finding.proposed_line_items).length === 0) return null
  return canEditLines ? null : 'openFindings.banner.linesBlocked'
}

/** The open (unanswered) mechanic findings at the top of the order, with the advisor's answers. */
export function OpenFindingsBanner({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const query = useQuery(orderFindingsQuery(order.id))
  const open = useMemo(
    () => (query.data?.data ?? []).filter((finding) => finding.status === 'PENDING'),
    [query.data],
  )
  const answer = useAnswerFinding(order.id, order.tasks, showEstimate)
  const { accept, setRejectingId } = answer
  const canEditLines = can(access, 'workshop.task.lines.edit')
  const phoneAnswer = usePhoneFindingDialog(order, open)

  const labels = useMemo(
    () => ({ accept: t('openFindings.banner.accept'), reject: t('openFindings.banner.reject') }),
    [t],
  )
  const [acceptAction, rejectAction] = useMemo(() => createMechanicFindingAnswerActions(labels), [labels])
  const runContext = useMemo<MechanicFindingAnswerContext>(
    () => ({
      accept: async (proposalId) => {
        const finding = open.find((entry) => entry.proposal_id === proposalId)
        if (finding) await accept(finding)
      },
      reject: setRejectingId,
    }),
    [open, accept, setRejectingId],
  )

  const taskTitle = useCallback(
    (finding: WorkshopMechanicFinding) => order.tasks?.find((task) => task.id === finding.workshop_task_id)?.title,
    [order.tasks],
  )
  const choicesFor = (key: 'acceptChoice' | 'rejectChoice' | 'phoneChoice') =>
    open.map((finding) => ({
      proposalId: finding.proposal_id,
      label: t(`openFindings.banner.${key}`, { task: taskTitle(finding) ?? finding.finding_text }),
      blocked: answer.isPending || acceptBlockedKey(finding, order, canEditLines) !== null,
    }))
  usePaletteAnswers(labels, choicesFor('acceptChoice'), choicesFor('rejectChoice'), runContext)
  usePalettePhone(phoneAnswer.label, choicesFor('phoneChoice'), phoneAnswer.context)

  if (open.length === 0) return null
  const phone = (order.callback_phone || order.customer?.phone || '').trim()
  // With a callback number on the button, the customer's own number is one of the others.
  const customerPhones = withFurtherPhones(order.customer?.phone, order.customer?.further_phones)

  return (
    <Card className='border-warning/40' data-testid='open-findings-banner'>
      <CardHeader className='pb-2'>
        <CardTitle className='text-base text-warning'>{t('openFindings.banner.heading')}</CardTitle>
      </CardHeader>
      <CardContent className='space-y-4'>
        {open.map((finding) => {
          const blockedKey = acceptBlockedKey(finding, order, canEditLines)
          const reason = blockedKey && can(access, 'agent.proposal.approve') ? t(blockedKey) : null
          const reasonId = `open-finding-reason-${finding.proposal_id}`
          const record: MechanicFindingAnswerRecord = {
            proposalId: finding.proposal_id,
            blocked: blockedKey !== null,
            choices: [],
          }
          const lines = parseFindingLines(finding.proposed_line_items)
          return (
            <article key={finding.proposal_id} className='space-y-2' data-testid={`open-finding-${finding.proposal_id}`}>
              <p className='text-sm text-muted-foreground'>
                {[finding.mechanic_name, formatDateTime(finding.created_at), taskTitle(finding)].filter(Boolean).join(', ')}
              </p>
              <p className='whitespace-pre-wrap break-words text-sm font-medium text-foreground'>{finding.finding_text}</p>
              {lines.length > 0 && (
                <MechanicFindingLines
                  lines={lines}
                  testId={`open-finding-lines-${finding.proposal_id}`}
                  showApproveNote={false}
                />
              )}
              <FindingMediaList media={finding.media} />
              <div className='flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start'>
                <div className='space-y-1'>
                  <RegistryActionButton
                    action={acceptAction}
                    record={record}
                    runContext={runContext}
                    access={access}
                    loading={answer.isPending}
                    whenUnavailable='disable'
                    variant='default'
                    className='min-h-11 w-full sm:w-auto'
                    aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
                    data-testid={`finding-accept-${finding.proposal_id}`}
                  />
                  <DisabledReason id={reasonId} reason={reason} />
                </div>
                <RegistryActionButton
                  action={phoneAnswer.action}
                  record={record}
                  runContext={phoneAnswer.context}
                  access={access}
                  disabled={answer.isPending}
                  whenUnavailable='disable'
                  variant='outline'
                  className='min-h-11'
                  aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
                  data-testid={`finding-phone-${finding.proposal_id}`}
                />
                {phone ? (
                  <div className='flex items-center gap-1'>
                    <CallCustomerButton phone={phone} />
                    <CustomerOtherPhones phones={customerPhones} shown={[phone]} callable />
                  </div>
                ) : null}
                <RegistryActionButton
                  action={rejectAction}
                  record={record}
                  runContext={runContext}
                  access={access}
                  disabled={answer.isPending}
                  variant='outline'
                  className='min-h-11'
                  data-testid={`finding-reject-${finding.proposal_id}`}
                />
              </div>
            </article>
          )
        })}
      </CardContent>
      {phoneAnswer.dialog}
      {answer.rejectingId && (
        <RejectFindingDialog
          key={answer.rejectingId}
          onClose={() => setRejectingId(null)}
          onConfirm={(value) => void answer.reject(value)}
          isPending={answer.isPending}
        />
      )}
    </Card>
  )
}

function CallCustomerButton({ phone }: { phone: string }) {
  const { t } = useTranslation('workshop')
  if (!hasPhoneDigits(phone)) return null
  return (
    <Button variant='outline' className='min-h-11 flex-1' asChild>
      <a href={contactHref('phone', phone)}>
        <Phone className='mr-2 h-4 w-4' aria-hidden='true' />
        {t('openFindings.banner.call')}
      </a>
    </Button>
  )
}

/** The per-finding "answer by phone" action and the dialog it opens. */
function usePhoneFindingDialog(order: WorkshopOrder, open: WorkshopMechanicFinding[]) {
  const { t } = useTranslation('workshop')
  const [findingId, setFindingId] = useState<string | null>(null)
  const label = t('openFindings.banner.phoneAnswer')
  const action = useMemo(() => createMechanicFindingPhoneAction(label), [label])
  const context = useMemo<MechanicFindingPhoneContext>(() => ({ phone: setFindingId }), [])
  const finding = open.find((entry) => entry.proposal_id === findingId)
  const dialog = finding ? (
    <PhoneAnswerDialog
      key={finding.proposal_id}
      orderId={order.id}
      finding={finding}
      task={order.tasks?.find((task) => task.id === finding.workshop_task_id)}
      onClose={() => setFindingId(null)}
    />
  ) : null
  return { label, action, context, dialog }
}

type Choices = MechanicFindingAnswerRecord['choices']

/** Cmd+K entry of the phone answer: one open finding opens directly, several are offered one by one. */
function usePalettePhone(label: string, choices: Choices, runContext: MechanicFindingPhoneContext) {
  const access = useAccess()
  const key = JSON.stringify(choices)
  const entry = useMemo(() => {
    const parsed = JSON.parse(key) as Choices
    const record: MechanicFindingAnswerRecord = {
      proposalId: parsed[0]?.proposalId ?? '',
      blocked: parsed.every((choice) => choice.blocked),
      choices: parsed,
    }
    const action = createMechanicFindingPhoneAction(label, parsed.length > 1)
    return { record, definitions: parsed.length > 0 ? [action] : [] }
  }, [key, label])
  usePublishPageActions(entry.definitions, entry.record, runContext, access)
}

/** Cmd+K: one open finding runs directly, several are offered one by one. */
function usePaletteAnswers(
  labels: { accept: string; reject: string },
  acceptChoices: Choices,
  rejectChoices: Choices,
  runContext: MechanicFindingAnswerContext,
) {
  const access = useAccess()
  const key = JSON.stringify([acceptChoices, rejectChoices])
  const entries = useMemo(() => {
    const [accepts, rejects] = JSON.parse(key) as [Choices, Choices]
    const several = accepts.length > 1
    const [accept, reject] = createMechanicFindingAnswerActions(labels, several)
    const recordOf = (choices: Choices): MechanicFindingAnswerRecord => ({
      proposalId: choices[0]?.proposalId ?? '',
      blocked: choices.every((choice) => choice.blocked),
      choices,
    })
    return {
      accept: accepts.length > 0 ? [accept] : [],
      reject: rejects.length > 0 ? [reject] : [],
      acceptRecord: recordOf(accepts),
      rejectRecord: recordOf(rejects),
    }
  }, [key, labels])
  usePublishPageActions(entries.accept, entries.acceptRecord, runContext, access)
  usePublishPageActions(entries.reject, entries.rejectRecord, runContext, access)
}

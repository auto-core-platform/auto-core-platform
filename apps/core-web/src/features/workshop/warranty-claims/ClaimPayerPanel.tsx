import { useTranslation } from 'react-i18next'

import type { WarrantyClaim } from '@/api/types'
import { PAYER_ACTIONS, warrantyClaimActionId } from '@/features/actions/warranty-claim-actions'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { isPaidBy, isSplitWithBearer, partialApproval, payerOptions, type ClaimedTask } from './claim-billing'
import type { useClaimPayer } from './use-claim-payer'
import type { WarrantyClaimActionButtonProps } from './use-warranty-claim-actions'
import { formatEur } from './warranty-claim-form'

type ClaimPayerPanelProps = {
  claim: WarrantyClaim
  payer: ReturnType<typeof useClaimPayer>
  buttonProps: WarrantyClaimActionButtonProps
}

function ClaimedTaskRow({ task }: { task: ClaimedTask }) {
  const { t } = useTranslation(['workshop', 'enums'])
  const open = task.lines.filter((line) => !line.billed)
  const payers = [...new Set((open.length > 0 ? open : task.lines).map((line) => line.payer))]
  return (
    <li className="space-y-0.5">
      <span>
        {task.title} · <span className="tabular-nums">{formatEur(task.claimedCents / 100)}</span> ·{' '}
        {t('workshop:warranty.billing.pays', {
          payer: payers.map((payer) => t(`enums:costBearer.${payer}`)).join(', '),
        })}
      </span>
      {task.otherCents > 0 && (
        <span className="block text-muted-foreground">
          {t('workshop:warranty.billing.alsoMoves', { amount: formatEur(task.otherCents / 100) })}
        </span>
      )}
    </li>
  )
}

/** AUT-4204: after the decision, shows who pays the claimed tasks and offers the matching payer. */
export function ClaimPayerPanel({ claim, payer, buttonProps }: ClaimPayerPanelProps) {
  const { t } = useTranslation(['workshop', 'enums'])
  const { outcome, claimed, blockedReason, payerBlockedReason, isSaving } = payer
  if (!outcome || claimed.length === 0) return null

  const isApproved = outcome === 'APPROVED'
  const options = payerOptions(claim.type, outcome)
  const open = claimed.flatMap((task) => task.lines.filter((line) => !line.billed))
  const partial = partialApproval(claim)
  const payers = open.map((line) => line.payer)
  const matches =
    isApproved &&
    open.length > 0 &&
    (payers.every((line) => options.includes(line)) || isSplitWithBearer(claim.type, partial?.bearer ?? null, payers))
  const offered = options.filter((option) => !payerBlockedReason(option))
  const reasons = [...new Set(options.flatMap((option) => payerBlockedReason(option) ?? []))]

  return (
    <section
      aria-labelledby="claim-payer-heading"
      className="space-y-3 rounded-md border px-4 py-3 text-sm"
      data-testid="claim-payer"
    >
      <h3 id="claim-payer-heading" className="font-semibold">
        {isApproved ? t('workshop:warranty.billing.approvedTitle') : t('workshop:warranty.billing.rejectedTitle')}
      </h3>
      <ul className="space-y-1">
        {claimed.map((task) => (
          <ClaimedTaskRow key={task.taskId} task={task} />
        ))}
      </ul>
      {/* AUT-4229: the header names the difference; a partial approval must not read as "all fits". */}
      {partial && <p className="text-muted-foreground">{t('workshop:warranty.difference.notSplit')}</p>}
      {!partial && matches && <p className="text-muted-foreground">{t('workshop:warranty.billing.matches')}</p>}
      {!matches && blockedReason && <p className="text-warning">{blockedReason}</p>}
      {!matches &&
        !blockedReason &&
        reasons.map((reason) => (
          <p key={reason} className="text-warning">
            {reason}
          </p>
        ))}
      {!matches && !blockedReason && offered.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {offered.map((option) => {
            const current = isPaidBy(claimed, option)
            return (
              <RegistryActionByIdButton
                key={option}
                {...buttonProps}
                actionId={warrantyClaimActionId(PAYER_ACTIONS[option].id, claim.id)}
                whenUnavailable="disable"
                variant={isApproved || current ? 'default' : 'outline'}
                className="min-h-11"
                disabled={isSaving}
                aria-pressed={isApproved ? undefined : current}
                label={
                  isApproved
                    ? t('workshop:warranty.billing.switchTo', { payer: t(`enums:costBearer.${option}`) })
                    : t(`enums:costBearer.${option}`)
                }
              />
            )
          })}
        </div>
      )}
    </section>
  )
}

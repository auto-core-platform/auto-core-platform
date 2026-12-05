import { useMemo } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import type { Access } from '@/access/access'
import type { WarrantyClaim } from '@/api/types'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import {
  createWarrantyClaimActions,
  warrantyClaimActionId,
  type WarrantyClaimActionContext,
  type WarrantyClaimActionDefinition,
  type WarrantyClaimPageHandlers,
  type WarrantyClaimsActionRecord,
} from '@/features/actions/warranty-claim-actions'
import { availableStatusChanges, canSubmitClaim, type WarrantyClaimDraft } from './warranty-claim-form'

/** Why the claim cannot be submitted yet (shown as the button title and as the Cmd+K toast), or undefined. */
export function warrantyClaimSubmitBlockedReason(
  t: TFunction<'workshop'>,
  draft: WarrantyClaimDraft,
  hasCancelledLine: boolean,
): string | undefined {
  if (hasCancelledLine) return t('warranty.editor.removeCancelledLine')
  return canSubmitClaim(draft) ? undefined : t('warranty.editor.submitRequirements')
}

export type WarrantyClaimActionButtonProps = {
  definitions: WarrantyClaimActionDefinition[]
  record: WarrantyClaimsActionRecord
  runContext: WarrantyClaimActionContext
  access: Access
  showIcon: false
}

type UseWarrantyClaimActionsOptions = {
  orderId: string
  claim: WarrantyClaim
  access: Access
  isBusy: boolean
  draft: WarrantyClaimDraft
  hasCancelledLine: boolean
  handlers: Required<WarrantyClaimPageHandlers>
}

/**
 * The registry actions of the open claim. Page buttons and Cmd+K (`?action=<id>`) run the same handlers;
 * submit and "use lines total" refuse with a toast when the page button would be disabled.
 */
export function useWarrantyClaimActions({
  orderId,
  claim,
  access,
  isBusy,
  draft,
  hasCancelledLine,
  handlers,
}: UseWarrantyClaimActionsOptions) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const definitions = useMemo(() => createWarrantyClaimActions(t), [t])
  const submitBlockedReason = warrantyClaimSubmitBlockedReason(t, draft, hasCancelledLine)
  const record: WarrantyClaimsActionRecord = { id: orderId, claims: [claim] }
  const runContext: WarrantyClaimActionContext = {
    navigate,
    page: {
      ...handlers,
      submit: () => {
        if (submitBlockedReason) toast.error(submitBlockedReason)
        else handlers.submit()
      },
      useLinesTotal: () => {
        if (draft.lineItemIds.length === 0) toast.error(t('registryActions.warrantyNoLinesSelected'))
        else handlers.useLinesTotal()
      },
    },
  }
  useRegistryActionParam(definitions, isBusy ? null : record, runContext, access)

  const buttonProps: WarrantyClaimActionButtonProps = {
    definitions,
    record,
    runContext,
    access,
    showIcon: false,
  }
  return { buttonProps, submitBlockedReason }
}

type WarrantyClaimStatusActionsProps = {
  claim: WarrantyClaim
  isBusy: boolean
  submitBlockedReason: string | undefined
  buttonProps: WarrantyClaimActionButtonProps
}

/** Print and the status changes the claim allows, in the editor header. */
export function WarrantyClaimStatusActions({
  claim,
  isBusy,
  submitBlockedReason,
  buttonProps,
}: WarrantyClaimStatusActionsProps) {
  const { t } = useTranslation('workshop')
  const statusChanges = availableStatusChanges(claim.status)
  const idFor = (parentId: string) => warrantyClaimActionId(parentId, claim.id)

  return (
    <>
      <RegistryActionByIdButton
        {...buttonProps}
        actionId={idFor(ENTITY_ACTION_IDS.warrantyClaimPrint)}
        variant='outline'
        disabled={isBusy}
        label={t('warranty.editor.print')}
      />
      {statusChanges.includes('SUBMITTED_EXTERNALLY') && (
        <RegistryActionByIdButton
          {...buttonProps}
          actionId={idFor(ENTITY_ACTION_IDS.warrantyClaimSubmit)}
          variant='default'
          disabled={isBusy || submitBlockedReason !== undefined}
          title={submitBlockedReason}
          label={t('warranty.editor.markSubmitted')}
        />
      )}
      {statusChanges.includes('APPROVED') && (
        <RegistryActionByIdButton
          {...buttonProps}
          actionId={idFor(ENTITY_ACTION_IDS.warrantyClaimApprove)}
          variant='outline'
          disabled={isBusy}
          label={t('warranty.editor.recordApproval')}
        />
      )}
      {statusChanges.includes('REJECTED') && (
        <RegistryActionByIdButton
          {...buttonProps}
          actionId={idFor(ENTITY_ACTION_IDS.warrantyClaimReject)}
          variant='outline'
          disabled={isBusy}
          label={t('warranty.editor.recordRejection')}
        />
      )}
      {statusChanges.includes('CLOSED') && (
        <RegistryActionByIdButton
          {...buttonProps}
          actionId={idFor(ENTITY_ACTION_IDS.warrantyClaimClose)}
          variant='outline'
          disabled={isBusy}
          label={t('warranty.editor.closeClaim')}
        />
      )}
    </>
  )
}

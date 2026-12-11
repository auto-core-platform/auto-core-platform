import type { TFunction } from 'i18next'
import type { NavigateFunction } from 'react-router-dom'
import { Mail, MailCheck, Phone } from 'lucide-react'

import type { WorkshopReadyEmailNotice } from '@/api/workshop-ready-email'
import { canRecordPhoneInformed, readyEmailFix } from '@/components/workshop/ready-email-actions'
import { canActOnReadyEmail } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { buildActionDialogHref } from './use-action-dialog-param'
import { workOrderDetailPath } from './work-order-detail-actions'

export type WorkOrderReadyEmailActionRecord = {
  orderId: string
  /** Code of the order's ready notice; null while the order has none (not completed). */
  noticeCode: WorkshopReadyEmailNotice['code'] | null
}

export type WorkOrderReadyEmailPageHandlers = {
  confirmEmail?: () => void
  phoneInformed?: () => void
  resend?: () => void
}

export type WorkOrderReadyEmailActionContext = {
  navigate: NavigateFunction
  page?: WorkOrderReadyEmailPageHandlers
}

function pageOrLink(id: string, handler: (page: WorkOrderReadyEmailPageHandlers) => (() => void) | undefined) {
  return (record: WorkOrderReadyEmailActionRecord, context: WorkOrderReadyEmailActionContext) => {
    const run = context.page ? handler(context.page) : undefined
    if (run) {
      run()
      return
    }
    context.navigate(buildActionDialogHref(workOrderDetailPath(record.orderId), id))
  }
}

function hasFix(record: WorkOrderReadyEmailActionRecord, fix: string): boolean {
  return record.noticeCode !== null && readyEmailFix(record.noticeCode) === fix
}

/** The ready notice actions of a completed order, offered on the card and in Cmd+K (AUT-2028). */
export function createWorkOrderReadyEmailActions(
  t: TFunction<'workshop'>,
): EntityActionDefinition<WorkOrderReadyEmailActionRecord, WorkOrderReadyEmailActionContext>[] {
  return [
    {
      id: ENTITY_ACTION_IDS.workOrderConfirmReadyEmail,
      kind: 'dialog',
      label: t('readyEmail.confirmEmail'),
      icon: MailCheck,
      isAllowed: canActOnReadyEmail,
      isEnabled: (record) => hasFix(record, 'CONFIRM_EMAIL'),
      run: pageOrLink(ENTITY_ACTION_IDS.workOrderConfirmReadyEmail, (page) => page.confirmEmail),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderResendReadyEmail,
      kind: 'run',
      label: t('readyEmail.resend'),
      icon: Mail,
      isAllowed: canActOnReadyEmail,
      isEnabled: (record) => hasFix(record, 'RESEND'),
      run: pageOrLink(ENTITY_ACTION_IDS.workOrderResendReadyEmail, (page) => page.resend),
    },
    {
      id: ENTITY_ACTION_IDS.workOrderReadyPhoneInformed,
      kind: 'run',
      label: t('readyEmail.phoneInformed'),
      icon: Phone,
      isAllowed: canActOnReadyEmail,
      isEnabled: (record) => record.noticeCode !== null && canRecordPhoneInformed(record.noticeCode),
      run: pageOrLink(ENTITY_ACTION_IDS.workOrderReadyPhoneInformed, (page) => page.phoneInformed),
    },
  ]
}

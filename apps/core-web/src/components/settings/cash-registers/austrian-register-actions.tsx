import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useSetUpCashRegister, type CashRegisterRecord } from '@/api/cash-registers'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { getErrorMessage } from '@/lib/error-utils'
import { DecommissionButton } from './decommission-button'
import { RegisterDutyWarnings } from './register-duty-warnings'
import { RegisterExportDialog } from './register-export-dialog'
import { RegisterOutageWarning } from './register-outage-warning'
import { RegisterReceiptsDialog } from './register-receipts-dialog'

type Props = { siteId: string; register: CashRegisterRecord; userVerified: boolean }

function SetUpButton({ siteId, register, userVerified }: Props) {
  const { t } = useTranslation('settings')
  const setUp = useSetUpCashRegister(siteId)
  const reasonId = React.useId()
  const run = () =>
    setUp.mutate(register.id, {
      onSuccess: (result) => {
        if (result.state === 'ACTIVE') toast.success(t('cashRegisters.setupDone'))
      },
      onError: (error) => toast.error(getErrorMessage(error, t('cashRegisters.setupFailed'))),
    })
  return (
    <div className="flex flex-col items-start gap-1 max-sm:items-stretch">
      <Button
        type="button"
        className="max-sm:min-h-11"
        disabled={!userVerified || setUp.isPending}
        aria-describedby={userVerified ? undefined : reasonId}
        onClick={run}
      >
        {t(register.startCheck ? 'cashRegisters.checkAgain' : 'cashRegisters.setUp')}
      </Button>
      <DisabledReason id={reasonId} reason={userVerified ? null : t('cashRegisters.userFirst')} />
    </div>
  )
}

/** Why no payment is possible, and the next step of an Austrian register (AUT-4498). */
export function AustrianRegisterActions(props: Props) {
  const { t } = useTranslation('settings')
  const { siteId, register } = props
  const pending = register.state === 'PENDING_SETUP'
  const canManage = can(useAccess(), 'cash_register.manage')
  return (
    <div className="space-y-2">
      {register.outage ? <RegisterOutageWarning siteId={siteId} register={register} canManage={canManage} /> : null}
      {register.duties ? <RegisterDutyWarnings duties={register.duties} /> : null}
      {pending && register.startCheck ? (
        <p role="status" className="text-sm text-destructive">
          {t(`cashRegisters.startCheck.${register.startCheck === 'FAILED' ? 'failed' : 'pending'}`)}
        </p>
      ) : null}
      <div className="flex flex-wrap items-start gap-2 max-sm:flex-col max-sm:items-stretch">
        {canManage && pending ? <SetUpButton {...props} /> : null}
        {register.startCheck ? (
          <RegisterReceiptsDialog siteId={siteId} registerId={register.id} registerName={register.name} />
        ) : null}
        {register.serialNumber ? (
          <RegisterExportDialog siteId={siteId} registerId={register.id} registerName={register.name} />
        ) : null}
        {canManage && register.state !== 'DECOMMISSIONED' ? (
          <DecommissionButton siteId={siteId} register={register} label={t('cashRegisters.decommission')} text={t('cashRegisters.decommissionText')} />
        ) : null}
      </div>
    </div>
  )
}

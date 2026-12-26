import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useDecommissionCashRegister, useSetUpCashRegister, type CashRegisterRecord } from '@/api/cash-registers'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { getErrorMessage } from '@/lib/error-utils'
import { RegisterDutyWarnings } from './register-duty-warnings'
import { RegisterExportDialog } from './register-export-dialog'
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

function DecommissionButton({ siteId, register }: Props) {
  const { t } = useTranslation(['settings', 'common'])
  const [open, setOpen] = React.useState(false)
  const decommission = useDecommissionCashRegister(siteId)
  const run = () =>
    decommission.mutate(register.id, {
      onSuccess: () => {
        toast.success(t('cashRegisters.decommissioned'))
        setOpen(false)
      },
      onError: (error) => toast.error(getErrorMessage(error, t('cashRegisters.decommissionFailed'))),
    })
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="outline" className="max-sm:min-h-11">{t('cashRegisters.decommission')}</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('cashRegisters.decommissionTitle', { name: register.name })}</AlertDialogTitle>
          <AlertDialogDescription>{t('cashRegisters.decommissionText')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="max-sm:min-h-11">{t('common:actions.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            className="max-sm:min-h-11"
            disabled={decommission.isPending}
            onClick={(event) => {
              event.preventDefault()
              run()
            }}
          >
            {t('cashRegisters.decommission')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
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
        {canManage && register.state !== 'DECOMMISSIONED' ? <DecommissionButton {...props} /> : null}
      </div>
    </div>
  )
}

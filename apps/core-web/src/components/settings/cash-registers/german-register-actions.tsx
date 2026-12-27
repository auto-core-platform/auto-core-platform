import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useSetUpCashRegister, type CashRegisterRecord } from '@/api/cash-registers'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/lib/error-utils'
import { DecommissionButton } from './decommission-button'

type Props = { siteId: string; register: CashRegisterRecord }

/** The setup can take long; a repeat goes on at the step where it stopped. */
function SetUpStep({ siteId, register }: Props) {
  const { t } = useTranslation('settings')
  const setUp = useSetUpCashRegister(siteId)
  const run = () =>
    setUp.mutate(register.id, {
      onSuccess: () => toast.success(t('cashRegisters.setupDone')),
      onError: (error) => toast.error(getErrorMessage(error, t('cashRegisters.setupFailed'))),
    })
  return (
    <div className="flex flex-col items-start gap-1 max-sm:items-stretch">
      <Button type="button" className="max-sm:min-h-11" disabled={setUp.isPending} onClick={run}>
        {t(register.tse ? 'cashRegisters.tse.continueSetup' : 'cashRegisters.setUp')}
      </Button>
      {setUp.isPending ? (
        <p role="status" className="text-xs text-muted-foreground">{t('cashRegisters.tse.running')}</p>
      ) : null}
    </div>
  )
}

function EndOfUse({ siteId, register }: Props) {
  const { t } = useTranslation('settings')
  const inUse = register.state !== 'DECOMMISSIONED'
  if (!inUse && !register.tse?.endPending) return null
  return (
    <DecommissionButton
      siteId={siteId}
      register={register}
      label={t(inUse ? 'cashRegisters.decommission' : 'cashRegisters.tse.continueEnd')}
      text={t('cashRegisters.tse.decommissionText')}
    />
  )
}

/** TSE state and next step of a German register (AUT-4687). */
export function GermanRegisterActions({ siteId, register }: Props) {
  const { t } = useTranslation('settings')
  const canManage = can(useAccess(), 'cash_register.manage')
  const pending = register.state === 'PENDING_SETUP'
  return (
    <div className="space-y-2">
      {register.tse?.serialNumber ? (
        <p className="text-xs text-muted-foreground">
          {t('cashRegisters.tse.serial')} <span className="break-all font-mono">{register.tse.serialNumber}</span>
        </p>
      ) : null}
      {pending && register.tse ? (
        <p role="status" className="text-sm text-destructive">{t('cashRegisters.tse.unfinished')}</p>
      ) : null}
      {register.tse?.endPending ? (
        <p role="status" className="text-sm text-destructive">{t('cashRegisters.tse.endPending')}</p>
      ) : null}
      {canManage ? (
        <div className="flex flex-wrap items-start gap-2 max-sm:flex-col max-sm:items-stretch">
          {pending ? <SetUpStep siteId={siteId} register={register} /> : null}
          <EndOfUse siteId={siteId} register={register} />
        </div>
      ) : null}
    </div>
  )
}

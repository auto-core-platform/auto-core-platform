import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { canBeGrantedPayments } from '@/access/team-member-access'
import { type TenantMember, useUpdateTenantMember } from '@/api/tenant-members'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'

/** AUT-3326: the admin grants a sales member the right to collect cash and card payments; each change saves. */
export function MemberPaymentRight({ member, locked }: { member: TenantMember; locked: boolean }) {
  const { t } = useTranslation('settings')
  const update = useUpdateTenantMember()
  const id = useId()
  // The sheet keeps the member it was opened with, so the saved answer wins.
  const granted = update.data?.canCollectPayment ?? member.canCollectPayment

  if (!canBeGrantedPayments(member.role)) return null

  const save = async (canCollectPayment: boolean) => {
    try {
      await update.mutateAsync({ id: member.id, data: { canCollectPayment } })
      toast.success(t('team.sheet.payments.saved'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('team.sheet.payments.failed')))
    }
  }

  return (
    <div className='flex min-h-11 items-center gap-3'>
      <Checkbox
        id={id}
        checked={granted}
        disabled={update.isPending || !member.isActive || locked}
        onCheckedChange={(checked) => void save(checked === true)}
      />
      <Label htmlFor={id} className='flex min-h-11 items-center'>
        {t('team.sheet.payments.label')}
      </Label>
      <InfoHint label={t('team.sheet.payments.hintLabel')}>{t('team.sheet.payments.hint')}</InfoHint>
    </div>
  )
}

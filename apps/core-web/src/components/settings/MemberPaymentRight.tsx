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
export function MemberPaymentRight({
  member,
  locked,
  onSaved,
}: {
  member: TenantMember
  locked: boolean
  onSaved: (member: TenantMember) => void
}) {
  const { t } = useTranslation('settings')
  const update = useUpdateTenantMember()
  const id = useId()
  // AUT-870: the granting role may be one of several, beside a stronger one.
  const holdsRole = member.assignedRoles?.some((role) => role.systemKey === 'SALES')
  if (!holdsRole && !canBeGrantedPayments(member.role)) return null

  const save = async (canCollectPayment: boolean) => {
    try {
      onSaved(await update.mutateAsync({ id: member.id, data: { canCollectPayment } }))
      toast.success(t('team.sheet.payments.saved'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('team.sheet.payments.failed')))
    }
  }

  return (
    <div className='flex min-h-11 items-center gap-3'>
      <Checkbox
        id={id}
        checked={member.canCollectPayment}
        disabled={update.isPending || !member.isActive || locked}
        onCheckedChange={(checked) => void save(checked === true)}
      />
      <Label htmlFor={id} className='flex min-h-11 items-center'>
        {t('team.sheet.payments.label')}
      </Label>
      <InfoHint label={t('team.sheet.payments.infoAria')}>{t('team.sheet.payments.info')}</InfoHint>
    </div>
  )
}

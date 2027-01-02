import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { canBeGrantedDunningApproval } from '@/access/team-member-access'
import { useAuthSession } from '@/api/auth-session'
import { type TenantMember, useUpdateTenantMember } from '@/api/tenant-members'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'

/** AUT-1085: the business decides which accounting members approve dunning notices; each change saves. */
export function MemberDunningRight({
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
  const dunningEnabled = useAuthSession().data?.dunningEnabled === true
  // AUT-870: the granting role may be one of several, beside a stronger one.
  const holdsRole = member.assignedRoles?.some((role) => role.systemKey === 'ACCOUNTING')
  if (!dunningEnabled || (!holdsRole && !canBeGrantedDunningApproval(member.role))) return null

  const save = async (canApproveDunning: boolean) => {
    try {
      onSaved(await update.mutateAsync({ id: member.id, data: { canApproveDunning } }))
      toast.success(t('team.sheet.dunning.saved'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('team.sheet.dunning.failed')))
    }
  }

  return (
    <div className='flex min-h-11 items-center gap-3'>
      <Checkbox
        id={id}
        checked={member.canApproveDunning}
        disabled={update.isPending || !member.isActive || locked}
        onCheckedChange={(checked) => void save(checked === true)}
      />
      <Label htmlFor={id} className='flex min-h-11 items-center'>
        {t('team.sheet.dunning.label')}
      </Label>
      <InfoHint label={t('team.sheet.dunning.infoAria')}>{t('team.sheet.dunning.info')}</InfoHint>
    </div>
  )
}

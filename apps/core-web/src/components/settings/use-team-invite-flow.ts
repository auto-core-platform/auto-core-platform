import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  type TenantMember,
  type TenantMemberInvite,
  type TenantMemberRole,
  useInviteTenantMember,
  useResendTenantMemberInvite,
} from '@/api/tenant-members'
import { getErrorMessage } from '@/lib/error-utils'

type InviteForm = { email: string; role: TenantMemberRole }

const EMPTY_FORM: InviteForm = { email: '', role: 'TECH' }

/** State and actions of the invite dialog: form, result with copyable link, and "resend invitation". */
export function useTeamInviteFlow({ onResent }: { onResent: () => void }) {
  const { t } = useTranslation('settings')
  const inviteMutation = useInviteTenantMember()
  const resendMutation = useResendTenantMemberInvite()
  const [open, setOpen] = React.useState(false)
  const [form, setForm] = React.useState<InviteForm>(EMPTY_FORM)
  const [result, setResult] = React.useState<TenantMemberInvite | null>(null)

  const closeDialog = () => {
    setOpen(false)
    setResult(null)
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    try {
      const invite = await inviteMutation.mutateAsync({
        email: form.email.trim().toLowerCase(),
        role: form.role,
      })
      toast.success(t('team.toast.invited'))
      setForm(EMPTY_FORM)
      setResult(invite)
    } catch (inviteError: unknown) {
      toast.error(getErrorMessage(inviteError, t('team.toast.inviteFailed')))
    }
  }

  const resend = async (member: TenantMember) => {
    try {
      const invite = await resendMutation.mutateAsync(member.id)
      toast.success(invite.emailSent ? t('team.toast.resent') : t('team.toast.resentNoEmail'))
      setResult(invite)
      onResent()
      setOpen(true)
    } catch (resendError: unknown) {
      toast.error(getErrorMessage(resendError, t('team.toast.resendFailed')))
    }
  }

  return {
    open,
    form,
    result,
    isInviting: inviteMutation.isPending,
    isResending: resendMutation.isPending,
    openDialog: () => setOpen(true),
    closeDialog,
    onOpenChange: (next: boolean) => (next ? setOpen(true) : closeDialog()),
    setEmail: (email: string) => setForm((previous) => ({ ...previous, email })),
    setRole: (role: TenantMemberRole) => setForm((previous) => ({ ...previous, role })),
    submit,
    resend,
  }
}

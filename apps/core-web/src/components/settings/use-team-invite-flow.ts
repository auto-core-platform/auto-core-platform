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
import { useAuthSession } from '@/api/auth-session'
import { getErrorMessage } from '@/lib/error-utils'

type InviteForm = { email: string; role: TenantMemberRole; siteIds: string[] }

/** New form; the inviter's active site is preselected. */
function emptyForm(defaultSiteId: string | null | undefined): InviteForm {
  return { email: '', role: 'TECH', siteIds: defaultSiteId ? [defaultSiteId] : [] }
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** State and actions of the invite dialog: form, result with copyable link, and "resend invitation". */
export function useTeamInviteFlow({ onResent }: { onResent: () => void }) {
  const { t } = useTranslation('settings')
  const defaultSiteId = useAuthSession().data?.activeSiteId
  const inviteMutation = useInviteTenantMember()
  const resendMutation = useResendTenantMemberInvite()
  const [open, setOpen] = React.useState(false)
  const [form, setForm] = React.useState<InviteForm>(() => emptyForm(defaultSiteId))
  const [result, setResult] = React.useState<TenantMemberInvite | null>(null)
  const [emailError, setEmailError] = React.useState<string | null>(null)

  const closeDialog = () => {
    setOpen(false)
    setResult(null)
    setEmailError(null)
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (inviteMutation.isPending) return
    const email = form.email.trim().toLowerCase()
    if (!email || !EMAIL_PATTERN.test(email)) {
      setEmailError(email ? t('formErrors.emailInvalid') : t('formErrors.emailRequired'))
      return
    }
    setEmailError(null)
    try {
      const invite = await inviteMutation.mutateAsync({
        email,
        role: form.role,
        siteIds: form.siteIds,
      })
      toast.success(t('team.toast.invited'))
      setForm(emptyForm(defaultSiteId))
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
    emailError,
    isInviting: inviteMutation.isPending,
    isResending: resendMutation.isPending,
    openDialog: () => {
      setForm(emptyForm(defaultSiteId))
      setEmailError(null)
      setOpen(true)
    },
    closeDialog,
    onOpenChange: (next: boolean) => (next ? setOpen(true) : closeDialog()),
    setEmail: (email: string) => {
      setForm((previous) => ({ ...previous, email }))
      setEmailError(null)
    },
    setSiteIds: (siteIds: string[]) => setForm((previous) => ({ ...previous, siteIds })),
    setRole: (role: TenantMemberRole) => setForm((previous) => ({ ...previous, role })),
    submit,
    resend,
  }
}

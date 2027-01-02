import * as React from 'react'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  type TenantMember,
  type TenantMemberRole,
  useTenantMembers,
  useUpdateTenantMember,
} from '@/api/tenant-members'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { FieldError, fieldInvalidProps } from '@/components/ui/field-error'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { TeamInviteSuccess } from '@/components/settings/TeamInviteSuccess'
import { useTeamInviteFlow } from '@/components/settings/use-team-invite-flow'
import { useAuth } from '@/auth/AuthProvider'
import { InviteSitesField } from '@/components/settings/InviteSitesField'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { getErrorMessage } from '@/lib/error-utils'
import { formatTenantMemberRole } from '@/lib/i18n'
import { DiscardChangesDialog } from '@/components/ui/discard-changes-dialog'
import { useDiscardConfirm } from '@/hooks/useDiscardConfirm'
import { memberRoleLabel } from './member-role-label'

import { getDisplayName, getSelectableRoles, getTeamMemberAccess } from '@/access/team-member-access'
import { isInvitePending, TeamMemberSheetContent } from './TeamMemberSheetContent'

function normalizeSearch(value: string) {
  return value.trim().toLowerCase()
}

/** Name with the e-mail below it; an unnamed member shows the e-mail once. */
function MemberNameCell({ member }: { member: TenantMember }) {
  const displayName = getDisplayName(member)
  return (
    <div className='break-words'>
      <div className='font-medium'>{displayName}</div>
      {displayName !== member.email ? <div className='text-xs text-muted-foreground'>{member.email}</div> : null}
    </div>
  )
}

function MemberStatusCell({ member }: { member: TenantMember }) {
  const { t } = useTranslation('settings')
  if (!member.isActive) return <StatusBadge status='INACTIVE' />
  if (isInvitePending(member)) return <StatusBadge status='PENDING' label={t('team.status.invited')} />
  return <StatusBadge status='ACTIVE' label={t('team.status.active')} />
}

function roleHint(t: TFunction<'settings'>, role: TenantMemberRole) {
  switch (role) {
    case 'OWNER':
      return t('team.roleHints.OWNER')
    case 'ADMIN':
      return t('team.roleHints.ADMIN')
    case 'TECH':
      return t('team.roleHints.TECH')
    case 'SALES':
      return t('team.roleHints.SALES')
    case 'ACCOUNTING':
      return t('team.roleHints.ACCOUNTING')
    default:
      return t('team.roleHints.DEMO')
  }
}

function matchesMemberSearch(member: TenantMember, term: string, t: TFunction<'settings'>) {
  if (!term) return true

  const haystack = [
    member.email,
    member.firstName ?? '',
    member.lastName ?? '',
    getDisplayName(member),
    // The stored column says "TECH" for custom-only members: search what the row shows.
    member.assignedRoles ? '' : member.role,
    memberRoleLabel(member, t),
    member.isActive ? t('team.search.active') : t('team.search.inactive'),
    isInvitePending(member) ? t('team.status.invited') : '',
  ]

  return haystack.some((entry) => entry.toLowerCase().includes(term))
}

function sortMembers(
  members: TenantMember[],
  sortField: string | undefined,
  sortDirection: 'asc' | 'desc',
  t: TFunction<'settings'>,
) {
  if (!sortField) return members

  const direction = sortDirection === 'desc' ? -1 : 1

  return [...members].sort((left, right) => {
    if (sortField === 'email') {
      return direction * left.email.localeCompare(right.email)
    }

    if (sortField === 'role') {
      return direction * memberRoleLabel(left, t).localeCompare(memberRoleLabel(right, t))
    }

    if (sortField === 'isActive') {
      return direction * (Number(left.isActive) - Number(right.isActive))
    }

    if (sortField === 'name') {
      return direction * getDisplayName(left).localeCompare(getDisplayName(right))
    }

    return 0
  })
}

export function TeamSettingsTab() {
  const { t } = useTranslation(['settings', 'common'])
  const { user, claims } = useAuth()
  const callerRole = claims?.role
  const { queryParams, setPagination, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
  const { data: responseData, error, isLoading, refetch } = useTenantMembers({
    includeInactive: true,
    limit: 100,
  })
  const updateMutation = useUpdateTenantMember()

  const rolesDirty = React.useRef(false)
  // An unsaved role draft keeps the sheet open.
  const invite = useTeamInviteFlow({ onResent: () => { if (!rolesDirty.current) setSheetOpen(false) } })
  const [selectedMember, setSelectedMember] = React.useState<TenantMember | null>(null)
  const [sheetOpen, setSheetOpen] = React.useState(false)
  // The role draft lives in the sheet; closing it with unsaved roles asks first.
  const onRolesDirtyChange = React.useCallback((dirty: boolean) => {
    rolesDirty.current = dirty
  }, [])
  const discard = useDiscardConfirm({ isOpen: sheetOpen, extras: () => [rolesDirty.current, false], onOpenChange: setSheetOpen })

  const selectedAccess = selectedMember
    ? getTeamMemberAccess(selectedMember, { email: user?.email, role: callerRole })
    : null

  const members = React.useMemo(() => responseData?.data ?? [], [responseData?.data])

  const filteredMembers = React.useMemo(() => {
    const term = normalizeSearch(queryParams.search ?? '')
    return members.filter((member) => matchesMemberSearch(member, term, t))
  }, [members, queryParams.search, t])

  const sortedMembers = React.useMemo(
    () => sortMembers(filteredMembers, queryParams.sortField, queryParams.sortDirection ?? 'asc', t),
    [filteredMembers, queryParams.sortDirection, queryParams.sortField, t],
  )

  const pageSize = queryParams.pageSize
  const pageCount = Math.max(1, Math.ceil(sortedMembers.length / pageSize))
  const currentPage = Math.min(queryParams.page, pageCount)

  React.useEffect(() => {
    if (queryParams.page <= pageCount) return

    setPagination((previous) => ({
      ...previous,
      pageIndex: pageCount - 1,
    }))
  }, [pageCount, queryParams.page, setPagination])

  const pageStart = (currentPage - 1) * pageSize
  const pagedMembers = sortedMembers.slice(pageStart, pageStart + pageSize)

  const handleToggleActive = async (member: TenantMember) => {
    try {
      const updatedMember = await updateMutation.mutateAsync({
        id: member.id,
        data: { isActive: !member.isActive },
      })

      toast.success(
        updatedMember.isActive ? t('team.toast.reactivated') : t('team.toast.deactivated'),
      )
      // The roles stay; the update answers without them.
      setSelectedMember({ ...member, ...updatedMember })
    } catch (updateError: unknown) {
      toast.error(getErrorMessage(updateError, t('team.toast.statusFailed')))
    }
  }

  const handleRoleChange = async (member: TenantMember, nextRole: TenantMemberRole, replaceRoles?: boolean) => {
    if (nextRole === member.role && !replaceRoles) return
    try {
      const updatedMember = await updateMutation.mutateAsync({ id: member.id, data: { role: nextRole, ...(replaceRoles ? { replaceRoles } : {}) } })
      setSelectedMember(updatedMember)
      toast.success(t('team.toast.roleUpdated'))
    } catch (updateError: unknown) {
      toast.error(getErrorMessage(updateError, t('team.toast.roleFailed')))
    }
  }

  /** The role set changed: the row in the list carries the roles, the display role and the grants. */
  const handleRolesSaved = async (memberId: string) => {
    const fresh = (await refetch()).data?.data.find((member) => member.id === memberId)
    if (fresh) setSelectedMember((current) => (current?.id === memberId ? fresh : current))
  }

  const columns = React.useMemo<ColumnDef<TenantMember>[]>(
    () => [
      {
        id: 'name',
        meta: { mobile: 'title' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('team.columns.name')} />,
        cell: ({ row }) => <MemberNameCell member={row.original} />,
      },
      {
        accessorKey: 'role',
        meta: { mobile: 'subtitle' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('team.columns.role')} />,
        cell: ({ row }) => memberRoleLabel(row.original, t),
      },
      {
        accessorKey: 'isActive',
        meta: { mobile: 'status' },
        header: ({ column }) => <DataTableColumnHeader column={column} title={t('team.columns.status')} />,
        cell: ({ row }) => <MemberStatusCell member={row.original} />,
      },
    ],
    [t],
  )

  return (
    <div className='space-y-6'>
      <div className='flex justify-end'>
        <Button onClick={invite.openDialog}>
          {t('team.inviteButton')}
        </Button>
      </div>

      {error ? (
        <div className='rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive'>
          <div className='flex items-center justify-between gap-4'>
            <span>{getErrorMessage(error, t('team.loadFailed'))}</span>
            <Button variant='outline' size='sm' onClick={() => void refetch()}>
              {t('team.retry')}
            </Button>
          </div>
        </div>
      ) : null}

      <DataTable
        columns={columns}
        data={pagedMembers}
        pageCount={pageCount}
        isLoading={isLoading}
        searchPlaceholder={t('team.searchPlaceholder')}
        setPagination={setPagination}
        rowBehaviour={{
          onRowClick: (member) => {
            setSelectedMember(member)
            setSheetOpen(true)
          },
        }}
        {...tableState}
      />

      <Dialog open={invite.open} onOpenChange={invite.onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('team.inviteDialog.title')}</DialogTitle>
            <DialogDescription>
              {t('team.inviteDialog.description')}
            </DialogDescription>
          </DialogHeader>

          {invite.result ? (
            <TeamInviteSuccess invite={invite.result} onClose={invite.closeDialog} />
          ) : (
          <form onSubmit={invite.submit} noValidate className='space-y-4'>
            <div className='space-y-2'>
              <Label htmlFor='team-invite-email' className={REQUIRED_LABEL_CLASS}>{t('team.inviteDialog.email')}</Label>
              <Input
                id='team-invite-email'
                type='text'
                inputMode='email'
                autoComplete='email'
                value={invite.form.email}
                onChange={(event) => invite.setEmail(event.target.value)}
                placeholder={t('team.inviteDialog.emailPlaceholder')}
                aria-required
                {...fieldInvalidProps('team-invite-email-error', invite.emailError)}
              />
              <FieldError id='team-invite-email-error' message={invite.emailError} />
            </div>

            <div className='space-y-2'>
              <Label htmlFor='team-invite-role'>{t('team.inviteDialog.role')}</Label>
              <Select
                value={invite.form.role}
                onValueChange={(nextRole) => invite.setRole(nextRole as TenantMemberRole)}
              >
                <SelectTrigger id='team-invite-role'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {getSelectableRoles(callerRole).map((role) => (
                    <SelectItem key={role} value={role}>
                      {formatTenantMemberRole(role)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <ul className='space-y-1 text-xs text-muted-foreground' aria-label={t('team.roleHints.title')} data-testid='team-invite-role-hints'>
              {getSelectableRoles(callerRole).map((role) => (
                <li key={role} className={role === invite.form.role ? 'text-foreground' : undefined}>
                  <span className='font-medium'>{formatTenantMemberRole(role)}:</span> {roleHint(t, role)}
                </li>
              ))}
            </ul>

            <InviteSitesField selectedIds={invite.form.siteIds} onChange={invite.setSiteIds} />

            {invite.pending ? (
              <div
                className='space-y-2 rounded-md border border-border bg-muted/40 p-3'
                role='alert'
                data-testid='team-invite-pending'
              >
                <p className='text-sm'>{invite.pending.message}</p>
                <Button
                  type='button'
                  variant='outline'
                  className='min-h-11'
                  onClick={() => void invite.resendPending()}
                  disabled={invite.isResending}
                >
                  {t('team.inviteDialog.resend')}
                </Button>
              </div>
            ) : null}

            <DialogFooter>
              <Button type='button' variant='outline' onClick={() => invite.onOpenChange(false)}>
                {t('common:actions.cancel')}
              </Button>
              <Button type='submit' disabled={invite.isInviting}>
                {t('team.inviteDialog.submit')}
              </Button>
            </DialogFooter>
          </form>
          )}
        </DialogContent>
      </Dialog>

      <Sheet open={sheetOpen} onOpenChange={discard.requestOpenChange}>
        <SheetContent side='right' className='w-full overflow-y-auto sm:max-w-xl' onFocusCapture={discard.onFocusCapture}>
          <SheetHeader className='mb-6'>
            <SheetTitle>{t('team.sheet.title')}</SheetTitle>
            <SheetDescription>
              {t('team.sheet.description')}
            </SheetDescription>
          </SheetHeader>

          {selectedMember && selectedAccess ? (
            <TeamMemberSheetContent
              key={selectedMember.id}
              member={selectedMember}
              access={selectedAccess}
              callerRole={callerRole}
              isPending={updateMutation.isPending}
              onRoleChange={(nextRole, replaceRoles) => void handleRoleChange(selectedMember, nextRole, replaceRoles)}
              onToggleActive={() => void handleToggleActive(selectedMember)}
              onMemberSaved={(saved) =>
                // A late answer must not switch the sheet to a member that is no longer open.
                setSelectedMember((current) => (current?.id === saved.id ? { ...current, ...saved } : current))
              }
              onRolesSaved={() => void handleRolesSaved(selectedMember.id)}
              onRolesDirtyChange={onRolesDirtyChange}
              onResend={() => void invite.resend(selectedMember)}
              isResending={invite.isResending}
            />
          ) : null}
        </SheetContent>
        <DiscardChangesDialog {...discard.confirmProps} />
      </Sheet>
    </div>
  )
}
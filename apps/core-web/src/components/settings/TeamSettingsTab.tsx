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
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { TeamInviteSuccess } from '@/components/settings/TeamInviteSuccess'
import { useTeamInviteFlow } from '@/components/settings/use-team-invite-flow'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { getErrorMessage } from '@/lib/error-utils'
import { formatTenantMemberRole } from '@/lib/i18n'

const TEAM_ROLE_OPTIONS = ['OWNER', 'ADMIN', 'TECH', 'SALES', 'ACCOUNTING'] as const

function normalizeSearch(value: string) {
  return value.trim().toLowerCase()
}

function getDisplayName(member: TenantMember) {
  const fullName = [member.firstName, member.lastName].filter(Boolean).join(' ').trim()
  return fullName || member.email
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

function isInvitePending(member: TenantMember) {
  return member.isActive && member.invitationStatus === 'INVITED'
}

function MemberStatusCell({ member }: { member: TenantMember }) {
  const { t } = useTranslation('settings')
  if (!member.isActive) return <StatusBadge status='INACTIVE' />
  if (isInvitePending(member)) return <StatusBadge status='PENDING' label={t('team.status.invited')} />
  return null
}

function MemberSheetStatus({
  member,
  onResend,
  resending,
}: {
  member: TenantMember
  onResend: () => void
  resending: boolean
}) {
  const { t } = useTranslation('settings')
  const pending = isInvitePending(member)
  return (
    <>
      <MemberStatusCell member={member} />
      {member.isActive && !pending ? <StatusBadge status='ACTIVE' /> : null}
      {pending ? (
        <Button variant='outline' className='min-h-11' onClick={onResend} disabled={resending}>
          {t('team.sheet.resendInvite')}
        </Button>
      ) : null}
    </>
  )
}

function matchesMemberSearch(member: TenantMember, term: string, t: TFunction<'settings'>) {
  if (!term) return true

  const haystack = [
    member.email,
    member.firstName ?? '',
    member.lastName ?? '',
    getDisplayName(member),
    member.role,
    formatTenantMemberRole(member.role),
    member.isActive ? t('team.search.active') : t('team.search.inactive'),
    isInvitePending(member) ? t('team.status.invited') : '',
  ]

  return haystack.some((entry) => entry.toLowerCase().includes(term))
}

function sortMembers(
  members: TenantMember[],
  sortField?: string,
  sortDirection: 'asc' | 'desc' = 'asc',
) {
  if (!sortField) return members

  const direction = sortDirection === 'desc' ? -1 : 1

  return [...members].sort((left, right) => {
    if (sortField === 'email') {
      return direction * left.email.localeCompare(right.email)
    }

    if (sortField === 'role') {
      return direction * formatTenantMemberRole(left.role).localeCompare(formatTenantMemberRole(right.role))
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
  const { t } = useTranslation('settings')
  const { queryParams, setPagination, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
  const { data: responseData, error, isLoading, refetch } = useTenantMembers({
    includeInactive: true,
    limit: 100,
  })
  const updateMutation = useUpdateTenantMember()

  const invite = useTeamInviteFlow({ onResent: () => setSheetOpen(false) })
  const [selectedMember, setSelectedMember] = React.useState<TenantMember | null>(null)
  const [sheetOpen, setSheetOpen] = React.useState(false)

  const members = React.useMemo(() => responseData?.data ?? [], [responseData?.data])

  const filteredMembers = React.useMemo(() => {
    const term = normalizeSearch(queryParams.search ?? '')
    return members.filter((member) => matchesMemberSearch(member, term, t))
  }, [members, queryParams.search, t])

  const sortedMembers = React.useMemo(
    () => sortMembers(filteredMembers, queryParams.sortField, queryParams.sortDirection),
    [filteredMembers, queryParams.sortDirection, queryParams.sortField],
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
      setSelectedMember(updatedMember)
    } catch (updateError: unknown) {
      toast.error(getErrorMessage(updateError, t('team.toast.statusFailed')))
    }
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
        cell: ({ row }) => formatTenantMemberRole(row.original.role),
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
          <form onSubmit={invite.submit} className='space-y-4'>
            <div className='space-y-2'>
              <Label htmlFor='team-invite-email'>{t('team.inviteDialog.email')}</Label>
              <Input
                id='team-invite-email'
                type='email'
                value={invite.form.email}
                onChange={(event) => invite.setEmail(event.target.value)}
                placeholder={t('team.inviteDialog.emailPlaceholder')}
                required
              />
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
                  {TEAM_ROLE_OPTIONS.map((role) => (
                    <SelectItem key={role} value={role}>
                      {formatTenantMemberRole(role)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <DialogFooter>
              <Button type='submit' disabled={invite.isInviting}>
                {t('team.inviteDialog.submit')}
              </Button>
            </DialogFooter>
          </form>
          )}
        </DialogContent>
      </Dialog>

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side='right' className='w-full sm:max-w-xl'>
          <SheetHeader className='mb-6'>
            <SheetTitle>{t('team.sheet.title')}</SheetTitle>
            <SheetDescription>
              {t('team.sheet.description')}
            </SheetDescription>
          </SheetHeader>

          {selectedMember ? (
            <div className='space-y-6'>
              <div className='space-y-1'>
                <p className='text-sm font-medium text-foreground'>{getDisplayName(selectedMember)}</p>
                <p className='text-sm text-muted-foreground'>{selectedMember.email}</p>
              </div>

              <div className='space-y-2'>
                <Label>{t('team.sheet.role')}</Label>
                <Select
                  value={selectedMember.role}
                  disabled={updateMutation.isPending}
                  onValueChange={async (nextRole) => {
                    if (nextRole === selectedMember.role) return
                    try {
                      const updatedMember = await updateMutation.mutateAsync({
                        id: selectedMember.id,
                        data: { role: nextRole as TenantMemberRole },
                      })
                      setSelectedMember(updatedMember)
                      toast.success(t('team.toast.roleUpdated'))
                    } catch (updateError: unknown) {
                      toast.error(getErrorMessage(updateError, t('team.toast.roleFailed')))
                    }
                  }}
                >
                  <SelectTrigger aria-label={t('team.sheet.roleAria')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TEAM_ROLE_OPTIONS.map((role) => (
                      <SelectItem key={role} value={role}>
                        {formatTenantMemberRole(role)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className='space-y-2'>
                <Label>{t('team.sheet.status')}</Label>
                <MemberSheetStatus
                  member={selectedMember}
                  onResend={() => void invite.resend(selectedMember)}
                  resending={invite.isResending}
                />
              </div>

              <SheetFooter>
                <Button
                  variant={selectedMember.isActive ? 'destructive' : 'default'}
                  onClick={() => void handleToggleActive(selectedMember)}
                  disabled={updateMutation.isPending}
                >
                  {selectedMember.isActive ? t('team.sheet.deactivate') : t('team.sheet.reactivate')}
                </Button>
              </SheetFooter>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  )
}
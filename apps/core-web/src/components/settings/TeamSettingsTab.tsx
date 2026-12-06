import * as React from 'react'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  type TenantMember,
  type TenantMemberRole,
  useInviteTenantMember,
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
import { useAuth } from '@/auth/AuthProvider'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { getErrorMessage } from '@/lib/error-utils'
import { formatTenantMemberRole } from '@/lib/i18n'

import { getSelectableRoles, getTeamMemberAccess } from './team-member-access'

type InviteMemberFormState = {
  email: string
  role: TenantMemberRole
}

const defaultInviteMemberFormState: InviteMemberFormState = {
  email: '',
  role: 'TECH',
}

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
  const { user, claims } = useAuth()
  const callerRole = claims?.role
  const { queryParams, setPagination, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
  const { data: responseData, error, isLoading, refetch } = useTenantMembers({
    includeInactive: true,
    limit: 100,
  })
  const inviteMutation = useInviteTenantMember()
  const updateMutation = useUpdateTenantMember()

  const [inviteOpen, setInviteOpen] = React.useState(false)
  const [inviteFormState, setInviteFormState] = React.useState<InviteMemberFormState>(defaultInviteMemberFormState)
  const [selectedMember, setSelectedMember] = React.useState<TenantMember | null>(null)
  const [sheetOpen, setSheetOpen] = React.useState(false)

  const selectedAccess = selectedMember
    ? getTeamMemberAccess(selectedMember, { email: user?.email, role: callerRole })
    : null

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

  const handleInvite = async (event: React.FormEvent) => {
    event.preventDefault()

    try {
      await inviteMutation.mutateAsync({
        email: inviteFormState.email.trim().toLowerCase(),
        role: inviteFormState.role,
      })
      toast.success(t('team.toast.invited'))
      setInviteFormState(defaultInviteMemberFormState)
      setInviteOpen(false)
    } catch (inviteError: unknown) {
      toast.error(getErrorMessage(inviteError, t('team.toast.inviteFailed')))
    }
  }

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
        cell: ({ row }) =>
          !row.original.isActive ? <StatusBadge status="INACTIVE" /> : null,
      },
    ],
    [t],
  )

  return (
    <div className='space-y-6'>
      <div className='flex justify-end'>
        <Button onClick={() => setInviteOpen(true)}>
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

      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('team.inviteDialog.title')}</DialogTitle>
            <DialogDescription>
              {t('team.inviteDialog.description')}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleInvite} className='space-y-4'>
            <div className='space-y-2'>
              <Label htmlFor='team-invite-email'>{t('team.inviteDialog.email')}</Label>
              <Input
                id='team-invite-email'
                type='email'
                value={inviteFormState.email}
                onChange={(event) => setInviteFormState((previous) => ({
                  ...previous,
                  email: event.target.value,
                }))}
                placeholder={t('team.inviteDialog.emailPlaceholder')}
                required
              />
            </div>

            <div className='space-y-2'>
              <Label htmlFor='team-invite-role'>{t('team.inviteDialog.role')}</Label>
              <Select
                value={inviteFormState.role}
                onValueChange={(nextRole) => setInviteFormState((previous) => ({
                  ...previous,
                  role: nextRole as TenantMemberRole,
                }))}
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

            <DialogFooter>
              <Button type='submit' disabled={inviteMutation.isPending}>
                {t('team.inviteDialog.submit')}
              </Button>
            </DialogFooter>
          </form>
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
                  disabled={updateMutation.isPending || selectedAccess?.locked}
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
                    {getSelectableRoles(callerRole, selectedMember.role).map((role) => (
                      <SelectItem key={role} value={role}>
                        {formatTenantMemberRole(role)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {selectedAccess?.lockReason ? (
                  <p className='text-sm text-muted-foreground' data-testid='team-member-lock-hint'>
                    {t(`team.sheet.lock.${selectedAccess.lockReason}`)}
                  </p>
                ) : null}
              </div>

              <div className='space-y-2'>
                <Label>{t('team.sheet.status')}</Label>
                <StatusBadge status={selectedMember.isActive ? 'ACTIVE' : 'INACTIVE'} />
              </div>

              <SheetFooter>
                <Button
                  variant={selectedMember.isActive ? 'destructive' : 'default'}
                  onClick={() => void handleToggleActive(selectedMember)}
                  disabled={updateMutation.isPending || selectedAccess?.locked}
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
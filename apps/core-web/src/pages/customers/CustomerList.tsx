import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createCustomerPageActions } from '@/features/actions/customer-vehicle-page-actions'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { useEffect, useMemo } from 'react'
import { type LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useTranslation } from 'react-i18next'
import { useCustomerListState } from '@/api/customer-list'
import type { Customer } from '@/api/types'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { CustomerDialog } from '@/components/customers/CustomerDialog'
import { CustomFieldListFilters } from '@/components/custom-fields/CustomFieldListFilters'
import { useCustomFieldList } from '@/components/custom-fields/use-custom-field-list'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionAccess } from '@/features/actions/use-action-access'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'
import { DataTable } from '@/components/data-table/DataTable'
import { PageHeader } from '@/components/layout/PageHeader'
import { useActionDialogParam } from '@/features/actions/use-action-dialog-param'
import { DASHBOARD_WIDGET_SOURCE_CUSTOMERS } from '@/features/dashboard-widgets/sources'
import { useIsMobile } from '@/hooks/use-mobile'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { CustomerPeekSheet } from '@/features/peek/CustomerPeekSheet'
import { usePeekSearchParam } from '@/features/peek/use-peek-search-param'
import { CustomerIconCell, CustomerNameCell } from './customer-list-cells'
import { useCustomerListRowBehaviour } from './useCustomerListRowBehaviour'
import { useCustomerPendingCreate } from './useCustomerPendingCreate'
import { CustomerRestrictedFilter } from '@/components/customers/CustomerRestrictedFilter'

export const CUSTOMER_CREATE_DIALOG_ACTION_IDS = [ENTITY_ACTION_IDS.customerCreate, 'create'] as const

export default function CustomerList() {
  const { t } = useTranslation('customers')
  const actions = createCustomerPageActions(t)
  const actionNavigation = useRecordActionNavigation()
  const isMobile = useIsMobile()
  useEffect(() => {
    void ensureNamespaceLoaded('customers')
  }, [])
  const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
  const restrictedOnly = queryParams.filters.some((f) => f.field === 'restricted' && f.value === 'true')
  const handleRestrictedToggle = (next: boolean) => {
    const otherFilters = tableState.columnFilters.filter((f) => f.id !== 'restricted')
    tableState.setColumnFilters(next ? [...otherFilters, { id: 'restricted', value: 'true' }] : otherFilters)
  }
  const customFields = useCustomFieldList<Customer>('CUSTOMER')
  const list = useCustomerListState(queryParams, customFields.params)

  const customers = list.customers
  const pending = useCustomerPendingCreate(customers, list.dataUpdatedAt)

  const access = useActionAccess()
  const { open: isDialogOpen, onOpenChange: setIsDialogOpen } = useActionDialogParam(
    CUSTOMER_CREATE_DIALOG_ACTION_IDS,
  )

  const peek = usePeekSearchParam()
  const rowBehaviour = useCustomerListRowBehaviour(peek.openPeek, customers)

  // Memoized so every cell keeps its component identity: DataTable renders `cell` with flexRender,
  // which mounts it as a component. A new array on every render remounted all cell contents
  // whenever the list re-rendered for an unrelated reason (for example a site or saved-view query
  // settling), so a hovered tooltip closed and a focused phone link lost focus.
  const { dismiss: dismissPending, editFailed: editFailedPending } = pending
  const customFieldColumns = customFields.columns
  const columns = useMemo<ColumnDef<Customer>[]>(() => [
    {
      id: 'icon',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="" className="w-[50px]" />
      ),
      cell: ({ row }) => (
        <div className="w-[50px]">
          <CustomerIconCell customer={row.original} />
        </div>
      ),
      enableSorting: false,
      enableHiding: false,
    },
    {
      id: 'company_name',
      accessorFn: (customer) => [customer.company_name, customer.first_name, customer.last_name].filter(Boolean).join(' '),
      meta: { mobile: 'title' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('list.columns.name')} />
      ),
      cell: ({ row }) => <CustomerNameCell customer={row.original} onDismiss={dismissPending} onEdit={editFailedPending} />,
    },
    {
      id: 'email',
      accessorFn: (customer) => [customer.email, customer.phone].filter(Boolean).join(' '),
      meta: { mobile: 'details' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('list.columns.contact')} />
      ),
      cell: ({ row }) => {
        const phone = row.original.phone?.trim()
        const email = row.original.email
        return (
          <div className="flex w-full min-w-0 max-w-full flex-col text-sm">
            {/* Ellipsis keeps each token intact; the tooltip and title keep the full address. */}
            {email ? (
              <Tooltip delayDuration={0}>
                <TooltipTrigger asChild>
                  <span className="block min-w-0 max-w-full truncate" title={email}>
                    {email}
                  </span>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs break-words">{email}</TooltipContent>
              </Tooltip>
            ) : (
              <span className="block min-w-0 max-w-full truncate" />
            )}
            {phone ? (
              isMobile ? (
                <a
                  href={`tel:${phone.replace(/[^\d+]/g, '')}`}
                  className="inline-flex min-h-11 min-w-11 max-w-full items-center text-muted-foreground"
                >
                  {phone}
                </a>
              ) : (
                <span className="text-muted-foreground">{phone}</span>
              )
            ) : null}
          </div>
        )
      },
    },
    {
      id: 'address_city',
      accessorFn: (customer) => [customer.address_city, customer.address_country].filter(Boolean).join(' '),
      meta: { mobile: 'subtitle' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('list.columns.location')} />
      ),
      cell: ({ row }) => (
        <div className="text-sm">
          {row.original.address_city} {row.original.address_country}
        </div>
      ),
    },
    ...customFieldColumns,
  ], [t, isMobile, dismissPending, editFailedPending, customFieldColumns])

  return (
    <>
      <PageHeader
        title={t('list.title')}
        actions={
          <RegistryActionButton className="max-sm:min-h-11" variant="default" action={actions.create} record={{ id: '' }} runContext={actionNavigation} access={access} label={t('list.addCustomer')} />
        }
      />

      <DataTable
        columns={columns}
        data={pending.rows}
        saveViewTitle={t('list.saveViewTitle')}
        dashboardSource={DASHBOARD_WIDGET_SOURCE_CUSTOMERS}
        enableMobileCsvExport={customFields.definitions.length > 0}
        toolbarFilters={
          <div className="flex flex-wrap items-center gap-2">
            <CustomerRestrictedFilter restrictedOnly={restrictedOnly} onToggle={handleRestrictedToggle} />
            <CustomFieldListFilters definitions={customFields.definitions} filters={customFields.filters} onApply={customFields.apply} />
          </div>
        }
        {...list.tableProps}
        searchPlaceholder={t('list.searchPlaceholder')}
        emptyState={
          list.isError
            ? undefined
            : {
                message: t('list.empty'),
                action: (
                  <RegistryActionButton className="max-sm:min-h-11" variant="default" action={actions.create} record={{ id: '' }} runContext={actionNavigation} access={access} label={t('list.emptyAction')} />
                ),
              }
        }
        rowBehaviour={rowBehaviour}
        {...tableState}
      />

      <CustomerDialog
        open={isDialogOpen}
        onOpenChange={setIsDialogOpen}
        onCreate={pending.submit}
      />
      <CustomerDialog
        open={pending.draft !== null}
        onOpenChange={(next) => !next && pending.closeDraft()}
        initialValues={pending.draft ?? undefined}
        onCreate={pending.submit}
      />
      <CustomerPeekSheet
        peekId={peek.peekId}
        isPeekOpen={peek.isPeekOpen}
        closePeek={peek.closePeek}
      />
    </>
  )
}

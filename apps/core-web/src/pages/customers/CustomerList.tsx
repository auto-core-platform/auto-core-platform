import { ListSiteScopeNote } from '@/features/site-scope/SiteScopeNote'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createCustomerPageActions } from '@/features/actions/customer-vehicle-page-actions'
import { useRecordActionNavigation } from '@/features/actions/use-record-action-navigation'
import { useCallback, useEffect } from 'react'
import { type LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useTranslation } from 'react-i18next'
import { useCustomerListState } from '@/api/customer-list'
import type { Customer } from '@/api/types'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { CustomerDialog } from '@/components/customers/CustomerDialog'
import { CustomFieldListFilters } from '@/components/custom-fields/CustomFieldListFilters'
import { useCustomFieldList } from '@/components/custom-fields/use-custom-field-list'
import { customFieldSearchHit } from '@/components/custom-fields/custom-field-search-hit'
import { listEmptyState } from '@/components/custom-fields/custom-filter-empty-state'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { canCreateCustomer } from '@/features/actions/action-role-predicates'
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
import { CustomerAdvertisingBlockedFilter } from '@/components/customers/CustomerAdvertisingBlockedFilter'
import { CustomerPrivacyStaleFilter } from '@/components/customers/CustomerPrivacyStaleFilter'
import { CustomerRestrictedFilter } from '@/components/customers/CustomerRestrictedFilter'

export const CUSTOMER_CREATE_DIALOG_ACTION_IDS = [ENTITY_ACTION_IDS.customerCreate, 'create'] as const

type CustomerCellProps = { row: { original: Customer } }

function IconColumnCell({ row }: CustomerCellProps) {
  return (
    <div className="w-[50px]">
      <CustomerIconCell customer={row.original} />
    </div>
  )
}

function ContactColumnCell({ row }: CustomerCellProps) {
  const isMobile = useIsMobile()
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
}

function LocationColumnCell({ row }: CustomerCellProps) {
  return (
    <div className="text-sm">
      {row.original.address_city} {row.original.address_country}
    </div>
  )
}

export default function CustomerList() {
  const { t } = useTranslation('customers')
  const actions = createCustomerPageActions(t)
  const actionNavigation = useRecordActionNavigation()
  useEffect(() => {
    void ensureNamespaceLoaded('customers')
  }, [])
  const { queryParams, ...tableState } = useDataTableQuery({ defaultPageSize: 10 })
  const restrictedOnly = queryParams.filters.some((f) => f.field === 'restricted' && f.value === 'true')
  const handleRestrictedToggle = (next: boolean) => {
    const otherFilters = tableState.columnFilters.filter((f) => f.id !== 'restricted')
    tableState.setColumnFilters(next ? [...otherFilters, { id: 'restricted', value: 'true' }] : otherFilters)
  }
  const privacyStaleOnly = queryParams.filters.some((f) => f.field === 'privacy_stale' && f.value === 'true')
  const handlePrivacyStaleToggle = (next: boolean) => {
    const otherFilters = tableState.columnFilters.filter((f) => f.id !== 'privacy_stale')
    tableState.setColumnFilters(next ? [...otherFilters, { id: 'privacy_stale', value: 'true' }] : otherFilters)
  }
  const advertisingBlockedOnly = queryParams.filters.some((f) => f.field === 'advertising_blocked' && f.value === 'true')
  const handleAdvertisingBlockedToggle = (next: boolean) => {
    const otherFilters = tableState.columnFilters.filter((f) => f.id !== 'advertising_blocked')
    tableState.setColumnFilters(next ? [...otherFilters, { id: 'advertising_blocked', value: 'true' }] : otherFilters)
  }
  const customFields = useCustomFieldList<Customer>('CUSTOMER')
  const list = useCustomerListState(queryParams, customFields.params)

  const customers = list.customers

  const access = useActionAccess()
  const { open: isDialogOpen, onOpenChange: setIsDialogOpen } = useActionDialogParam(
    CUSTOMER_CREATE_DIALOG_ACTION_IDS,
  )

  const peek = usePeekSearchParam()
  const rowBehaviour = useCustomerListRowBehaviour(peek.openPeek, customers)

  // Stable cell renderers: DataTable mounts `cell` as a component through flexRender, so a new
  // function on every render remounted every cell whenever the list re-rendered for an unrelated
  // reason (for example a site or saved-view query settling). A hovered tooltip closed, a focused
  // phone link lost focus, and the e2e tests measured detached nodes.
  const { definitions } = customFields
  const { search } = queryParams
  const renderNameCell = useCallback(
    ({ row }: CustomerCellProps) => (
      <CustomerNameCell customer={row.original} searchHit={customFieldSearchHit(definitions, row.original.custom_fields, search)} />
    ),
    [definitions, search],
  )

  const columns: ColumnDef<Customer>[] = [
    {
      id: 'icon',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="" className="w-[50px]" />
      ),
      cell: IconColumnCell,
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
      cell: renderNameCell,
    },
    {
      id: 'email',
      accessorFn: (customer) => [customer.email, customer.phone].filter(Boolean).join(' '),
      meta: { mobile: 'details' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('list.columns.contact')} />
      ),
      cell: ContactColumnCell,
    },
    {
      id: 'address_city',
      accessorFn: (customer) => [customer.address_city, customer.address_country].filter(Boolean).join(' '),
      meta: { mobile: 'subtitle' },
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title={t('list.columns.location')} />
      ),
      cell: LocationColumnCell,
    },
    ...customFields.columns,
  ]

  return (
    <>
      <PageHeader
        title={t('list.title')}
        description={<ListSiteScopeNote />}
        actions={
          <RegistryActionButton className="max-sm:min-h-11" variant="default" action={actions.create} record={{ id: '' }} runContext={actionNavigation} access={access} label={t('list.addCustomer')} />
        }
      />

      <DataTable
        columns={columns}
        data={customers}
        saveViewTitle={t('list.saveViewTitle')}
        dashboardSource={DASHBOARD_WIDGET_SOURCE_CUSTOMERS}
        enableMobileCsvExport={customFields.definitions.length > 0}
        toolbarFilters={
          <div className="flex min-w-0 basis-full flex-wrap items-center gap-2">
            <CustomerRestrictedFilter restrictedOnly={restrictedOnly} onToggle={handleRestrictedToggle} />
            <CustomerPrivacyStaleFilter active={privacyStaleOnly} onToggle={handlePrivacyStaleToggle} />
            <CustomerAdvertisingBlockedFilter active={advertisingBlockedOnly} onToggle={handleAdvertisingBlockedToggle} />
            <CustomFieldListFilters definitions={customFields.definitions} filters={customFields.filters} onApply={customFields.apply} />
          </div>
        }
        {...list.tableProps}
        searchPlaceholder={t('list.searchPlaceholder')}
        suggestionType="customer"
        emptyState={
          list.isError
            ? undefined
            : listEmptyState(customFields, t('list.emptyFiltered'), {
                message: t('list.empty'),
                action: (
                  <RegistryActionButton className="max-sm:min-h-11" variant="default" action={actions.create} record={{ id: '' }} runContext={actionNavigation} access={access} label={t('list.emptyAction')} />
                ),
              })
        }
        rowBehaviour={rowBehaviour}
        {...tableState}
      />

      <CustomerDialog
        open={isDialogOpen && canCreateCustomer(access)}
        onOpenChange={setIsDialogOpen}
        withOpen
      />
      <CustomerPeekSheet
        peekId={peek.peekId}
        isPeekOpen={peek.isPeekOpen}
        closePeek={peek.closePeek}
      />
    </>
  )
}

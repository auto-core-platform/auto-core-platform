import { useLiftCustomerLegacyRestriction } from '@/api/customers'
import { useEndVehicleParty, type VehiclePartyResponse } from '@/api/vehicles'
import { getErrorMessage } from '@/lib/error-utils'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Archive, ArchiveRestore, ArrowLeft, Copy, Download, FileText, Merge, Package, Plus, Receipt, ShieldCheck, RefreshCw, Trash2, Wrench } from 'lucide-react'
import type { Vehicle } from '@/api/types'
import type { TFunction } from 'i18next'
import type { NavigateFunction, SetURLSearchParams } from 'react-router-dom'

import { canRecordVehicleInspection } from '@/components/vehicles/vehicle-pickerl-permissions'
import { buildNewEstimateHref } from '@/features/workshop/new-estimate-prefill'
import { canManageWorkshopEstimates } from '@/features/workshop/workshop-estimate-permissions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { canCreateVehicle, canCreateVehicleCampaign, canEditVehicle, canCreateCustomer, canCreateInvoiceDraft, canCreateSalesOrder, canCreateWorkshopEntry, canDecommissionVehicle, canDeleteVehicle, canOpenVehicle, canManageVehicleParties, canManageCustomerConsent, canLiftCustomerLegacyRestriction, canReadCustomerConsent, canMergeCustomers, canUpdateCustomer, canLiftCustomerPrivacyObjection, canResolveVehicleIdentity } from './action-role-predicates'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'
import { ACTION_DIALOG_SEARCH_PARAM, buildActionDialogHref } from './use-action-dialog-param'

export type RecordActionNavigation = {
  navigate: NavigateFunction
  location?: { pathname: string; search: string }
  setSearchParams?: SetURLSearchParams
  /** The customer page opens the estimate dialog in place; the URL stays on the customer. */
  openNewEstimate?: (customerId: string) => void
}

export function openRecordActionDialog(
  pathname: string,
  id: string,
  { navigate, location, setSearchParams }: RecordActionNavigation,
  tab?: string,
) {
  const samePage = pathname === location?.pathname
  const params = new URLSearchParams(samePage ? location.search : '')
  if (tab) params.set('tab', tab)
  if (samePage && setSearchParams) {
    params.set(ACTION_DIALOG_SEARCH_PARAM, id)
    setSearchParams(params, { replace: true })
  } else {
    navigate(buildActionDialogHref(pathname, id, params.toString()), { replace: samePage })
  }
}

type RecordTarget = { id: string }
/** Customer records may carry email and phone: without both no consent can be recorded (AUT-2816, AUT-2832). */
type CustomerContactTarget = RecordTarget & { email?: string | null; phone?: string | null }
/** The page knows whether the block is set; records without the field (Cmd+K) are not judged. */
type CustomerBlockTarget = RecordTarget & { advertisingBlocked?: boolean }
type RecordAction = EntityActionDefinition<RecordTarget, RecordActionNavigation>

function dialogAction(
  id: string,
  label: string,
  path: (record: RecordTarget) => string,
  isAllowed: RecordAction['isAllowed'],
  icon?: RecordAction['icon'],
  tab?: string,
): RecordAction {
  return {
    id,
    label,
    kind: 'dialog',
    icon,
    isAllowed,
    isEnabled: () => true,
    run: (record, context) => openRecordActionDialog(path(record), id, context, tab),
  }
}

/** Records that carry both contact fields and have neither; records without a field are not judged. */
function lacksContact({ email, phone }: CustomerContactTarget): boolean {
  return email !== undefined && phone !== undefined && !email?.trim() && !phone?.trim()
}

const customerPath = ({ id }: RecordTarget) => APP_ROUTE_PATHS.customerDetail.replace(':id', id)
const vehiclePath = ({ id }: RecordTarget) => APP_ROUTE_PATHS.vehicleDetail.replace(':id', id)

export function customerServiceVehicleActionId(vehicleId: string) {
  return `${ids.customerStartService}.${vehicleId.replaceAll('-', '')}`
}

export function customerServiceVehicleChoices(vehicles: Vehicle[]): RecordAction['children'] {
  if (vehicles.length < 2) return undefined

  return vehicles.map((vehicle) => {
    const id = customerServiceVehicleActionId(vehicle.id)
    const description = `${vehicle.year} ${vehicle.make} ${vehicle.model}`
    return {
      id,
      label: vehicle.plate ? `${description} (${vehicle.plate})` : description,
      description: vehicle.vin ?? undefined,
      run: (customer, context) => openRecordActionDialog(customerPath(customer), id, context),
    }
  })
}

export function createCustomerPageActions(t: TFunction<'customers'>) {
  const salesOrderHref = ({ id }: RecordTarget) =>
    '/sales-orders/new?' + new URLSearchParams({ customerId: id })
  const salesOrder: RecordAction & { href: typeof salesOrderHref } = {
    id: ids.customerNewSalesOrder,
    kind: 'navigate',
    label: t('detail.newSalesOrder'),
    icon: Package,
    isAllowed: canCreateSalesOrder,
    isEnabled: () => true,
    href: salesOrderHref,
    run: (record, { navigate }) => { navigate(salesOrderHref(record)) },
  }

  const freeInvoiceHref = ({ id }: RecordTarget) =>
    buildActionDialogHref(APP_ROUTE_PATHS.salesInvoices, ids.invoiceCreateFree, new URLSearchParams({ customerId: id }).toString())
  const freeInvoice: RecordAction & { href: typeof freeInvoiceHref } = {
    id: ids.customerNewFreeInvoice,
    kind: 'navigate',
    label: t('detail.freeInvoice'),
    icon: Receipt,
    isAllowed: canCreateInvoiceDraft,
    isEnabled: () => true,
    href: freeInvoiceHref,
    run: (record, { navigate }) => { navigate(freeInvoiceHref(record)) },
  }

  const newEstimate: RecordAction = {
    id: ids.customerNewEstimate,
    kind: 'navigate',
    label: t('detail.newEstimate'),
    icon: FileText,
    isAllowed: canManageWorkshopEstimates,
    isEnabled: () => true,
    run: ({ id }, { navigate, openNewEstimate }) => {
      if (openNewEstimate) openNewEstimate(id)
      else navigate(buildNewEstimateHref({ customerId: id }))
    },
  }

  return {
    newEstimate,
    create: dialogAction(ids.customerCreate, t('list.addCustomer'), () => APP_ROUTE_PATHS.customers, canCreateCustomer, Plus),
    salesOrder,
    freeInvoice,
    startService: dialogAction(ids.customerStartService, t('detail.startService'), customerPath, canCreateWorkshopEntry, Wrench),
    addVehicle: {
      ...dialogAction(ids.customerAddVehicle, t('detail.addVehicle'), customerPath, canCreateVehicle, Plus, 'vehicles'),
      paletteLabel: t('detail.addVehiclePalette'),
      searchKeywords: t('detail.addVehicleKeywords'),
    },
    privacy: {
      id: ids.customerPrivacyOpen,
      kind: 'navigate',
      label: t('privacy.actions.open'),
      icon: ShieldCheck,
      isAllowed: canReadCustomerConsent,
      isEnabled: () => true,
      run: ({ id }, { navigate }) => { navigate(`${customerPath({ id })}?tab=consent`) },
    } satisfies RecordAction,
    grant: {
      ...dialogAction(ids.customerGrantConsent, t('consent.recordGrant'), customerPath, canManageCustomerConsent, undefined, 'consent'),
      isEnabled: (record: CustomerContactTarget) => !lacksContact(record),
      whenUnavailable: 'disable',
      unavailableReason: (record: CustomerContactTarget) => (lacksContact(record) ? t('consent.noContact') : undefined),
    } as EntityActionDefinition<CustomerContactTarget, RecordActionNavigation>,
    revoke: dialogAction(ids.customerRevokeConsent, t('consent.recordRevoke'), customerPath, canManageCustomerConsent, undefined, 'consent'),
    setAdvertisingBlock: {
      ...dialogAction(ids.customerSetAdvertisingBlock, t('advertisingBlock.set'), customerPath, canManageCustomerConsent),
      isEnabled: (record: CustomerBlockTarget) => !record.advertisingBlocked,
    } as EntityActionDefinition<CustomerBlockTarget, RecordActionNavigation>,
    removeAdvertisingBlock: dialogAction(ids.customerRemoveAdvertisingBlock, t('advertisingBlock.mail_stop.remove'), customerPath, canManageCustomerConsent),
    liftPrivacyObjection: dialogAction(ids.customerLiftPrivacyObjection, t('advertisingBlock.privacy_objection.remove'), customerPath, canLiftCustomerPrivacyObjection),
    editPhones: {
      ...dialogAction(ids.customerEditPhones, t('phones.action'), customerPath, canUpdateCustomer),
      paletteLabel: t('phones.paletteLabel'),
      searchKeywords: t('phones.keywords'),
    },
    merge: {
      ...dialogAction(ids.customerMerge, t('merge.action'), customerPath, canMergeCustomers, Merge),
      paletteLabel: t('merge.title'),
      searchKeywords: t('merge.keywords'),
    },
  }
}

export function useLiftCustomerLegacyRestrictionAction(): EntityActionDefinition<
  { id: string; legacy_restricted_at?: string | null },
  void
> {
  const { t } = useTranslation('customers')
  const liftRestriction = useLiftCustomerLegacyRestriction()
  return {
    id: ids.customerLiftLegacyRestriction,
    kind: 'run',
    label: t('detail.liftRestriction'),
    icon: ShieldCheck,
    isAllowed: canLiftCustomerLegacyRestriction,
    isEnabled: (record) => record.legacy_restricted_at != null && !liftRestriction.isPending,
    confirm: {
      title: t('detail.liftRestrictionConfirmTitle'),
      description: t('detail.liftRestrictionConfirm'),
      confirmLabel: t('detail.liftRestriction'),
    },
    run: async (record) => {
      try {
        await liftRestriction.mutateAsync(record.id)
        toast.success(t('detail.liftRestrictionSuccess'))
      } catch (err) {
        toast.error(getErrorMessage(err, t('detail.liftRestrictionFailed')))
      }
    },
  }
}

type VehicleVinTarget = RecordTarget & { vin?: string | null }

type VehicleEstimateTarget = RecordTarget & { customer?: { id: string } | null }

/** Records that carry neither field (Cmd+K lists) are not judged; dealer stock has its own lifecycle. */
type VehicleLifecycleTarget = RecordTarget & { decommissioned_at?: string | null; inventory_role?: string | null }

function isOwnCustomerVehicle({ inventory_role }: VehicleLifecycleTarget): boolean {
  return inventory_role === undefined || inventory_role === 'CUSTOMER'
}

function vehicleLifecycleActions(t: TFunction<'vehicles'>) {
  return {
    decommission: {
      ...dialogAction(ids.vehicleDecommission, t('lifecycle.decommission.action'), vehiclePath, canDecommissionVehicle, Archive),
      isEnabled: (record: VehicleLifecycleTarget) => isOwnCustomerVehicle(record) && !record.decommissioned_at,
    } as EntityActionDefinition<VehicleLifecycleTarget, RecordActionNavigation>,
    reactivate: {
      ...dialogAction(ids.vehicleReactivate, t('lifecycle.reactivate.action'), vehiclePath, canDecommissionVehicle, ArchiveRestore),
      isEnabled: (record: VehicleLifecycleTarget) => isOwnCustomerVehicle(record) && Boolean(record.decommissioned_at),
    } as EntityActionDefinition<VehicleLifecycleTarget, RecordActionNavigation>,
    delete: {
      ...dialogAction(ids.vehicleDelete, t('lifecycle.delete.action'), vehiclePath, canDeleteVehicle, Trash2),
      isEnabled: isOwnCustomerVehicle,
    } as EntityActionDefinition<VehicleLifecycleTarget, RecordActionNavigation>,
  }
}

export function createVehiclePageActions(t: TFunction<'vehicles'>) {
  const back: RecordAction = {
    id: ids.vehicleBack,
    kind: 'navigate',
    label: t('detail.aria.goBack'),
    icon: ArrowLeft,
    isAllowed: canOpenVehicle,
    isEnabled: () => true,
    run: (_record, { navigate }) => { navigate(-1) },
  }

  const copyVin: EntityActionDefinition<{ vin: string }, undefined> = {
    id: ids.vehicleCopyVin,
    kind: 'run',
    label: t('detail.copyVinAria'),
    icon: Copy,
    isAllowed: canOpenVehicle,
    isEnabled: ({ vin }) => vin.length > 0,
    run: async ({ vin }) => {
      try {
        await navigator.clipboard.writeText(vin)
        toast.success(t('detail.vinCopied'))
      } catch {
        toast.error(t('detail.vinCopyFailed'))
      }
    },
  }

  const newEstimate: EntityActionDefinition<VehicleEstimateTarget, RecordActionNavigation> = {
    id: ids.vehicleNewEstimate,
    kind: 'navigate',
    label: t('detail.newEstimate'),
    icon: FileText,
    isAllowed: canManageWorkshopEstimates,
    isEnabled: () => true,
    run: ({ id, customer }, { navigate }) => { navigate(buildNewEstimateHref({ customerId: customer?.id, vehicleId: id })) },
  }

  return {
    ...vehicleLifecycleActions(t),
    newEstimate,
    create: dialogAction(ids.vehicleCreate, t('list.addVehicle'), () => APP_ROUTE_PATHS.vehicles, canCreateVehicle, Plus),
    edit: dialogAction(ids.vehicleEdit, t('detail.editVehicle'), vehiclePath, canEditVehicle),
    recordMileage: {
      ...dialogAction(ids.vehicleRecordMileage, t('detail.mileage.record'), vehiclePath, canEditVehicle),
      searchKeywords: t('detail.mileage.keywords'),
    },
    startService: dialogAction(ids.vehicleStartService, t('detail.serviceOrder'), vehiclePath, canOpenVehicle, Wrench),
    changeCustomer: dialogAction(ids.vehicleChangeCustomer, t('detail.changeCustomer'), vehiclePath, canEditVehicle),
    fetchData: {
      ...dialogAction(ids.vehicleFetchData, t('detail.fetchData'), vehiclePath, canResolveVehicleIdentity, RefreshCw),
      isEnabled: (record: VehicleVinTarget) => Boolean(record.vin),
    } as EntityActionDefinition<VehicleVinTarget, RecordActionNavigation>,
    addParty: dialogAction(ids.vehicleAddParty, t('parties.add'), vehiclePath, canManageVehicleParties, Plus),
    addCampaign: dialogAction(ids.vehicleCampaignAdd, t('campaign.add'), vehiclePath, canCreateVehicleCampaign, Plus),
    addNotice: dialogAction(ids.vehicleNoticeAdd, t('notices.add'), vehiclePath, canManageVehicleParties, Plus),
    back,
    copyVin,
  }
}

type VehicleInspectionTarget = RecordTarget & {
  connectionId?: string
  openOrder?: { id: string; is_active_site?: boolean } | null
}

export function createVehicleInspectionActions(t: TFunction<'vehicles'>) {
  const openOrder: EntityActionDefinition<VehicleInspectionTarget, RecordActionNavigation> = {
    id: ids.vehicleOpenInspectionOrder,
    kind: 'navigate',
    label: t('pickerlSection.openOrder'),
    isAllowed: canRecordVehicleInspection,
    isEnabled: (record) => Boolean(record.openOrder) && record.openOrder?.is_active_site !== false,
    run: ({ openOrder }, { navigate }) => {
      if (openOrder) navigate(APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', openOrder.id))
    },
  }

  return {
    record: dialogAction(ids.vehicleRecordInspection, t('pickerlSection.recordPickerl'), vehiclePath, canRecordVehicleInspection),
    import: {
      ...dialogAction(ids.vehicleImportInspection, t('pickerlSection.importInspection'), vehiclePath, canRecordVehicleInspection),
      isEnabled: (record: VehicleInspectionTarget) => Boolean(record.connectionId),
    },
    openOrder,
    createOrder: {
      ...dialogAction(ids.vehicleCreateInspectionOrder, t('pickerlSection.createOrder'), vehiclePath, canRecordVehicleInspection),
      isEnabled: (record: VehicleInspectionTarget) => record.openOrder === null,
    },
  }
}

export function createPickerlExportAction(t: TFunction<'vehicles'>): EntityActionDefinition<object, { exportCsv: () => Promise<void> }> {
  return {
    id: ids.vehiclePickerlExport,
    kind: 'run',
    label: t('pickerlDue.exportCsv'),
    icon: Download,
    isAllowed: canOpenVehicle,
    isEnabled: () => true,
    run: (_record, { exportCsv }) => exportCsv(),
  }
}


type VehiclePartyEndContext = { onEnd: (partyId: string) => void | Promise<void> }

export function createVehiclePartyEndAction(t: TFunction<'vehicles'>) {
  return {
    id: ids.vehicleEndParty,
    kind: 'run',
    label: t('parties.end'),
    destructive: true,
    confirm: {
      title: t('parties.endConfirmTitle'),
      description: t('parties.endConfirmDescription'),
      confirmLabel: t('parties.end'),
    },
    isAllowed: canManageVehicleParties,
    isEnabled: (party) => party.is_active,
    run: (party, { onEnd }) => onEnd(party.id),
  } satisfies EntityActionDefinition<VehiclePartyResponse, VehiclePartyEndContext>
}

export function useVehiclePartyEnd(vehicleId: string) {
  const { t } = useTranslation('vehicles')
  const endParty = useEndVehicleParty(vehicleId)
  const onEnd = async (partyId: string) => {
    try {
      await endParty.mutateAsync(partyId)
      toast.success(t('parties.ended'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('parties.endFailed')))
    }
  }

  return { onEnd, endingPartyId: endParty.isPending ? endParty.variables : undefined }
}

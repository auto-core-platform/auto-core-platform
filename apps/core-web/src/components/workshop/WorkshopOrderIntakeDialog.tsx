import { formatCustomerName } from '@/lib/format-customer-name'
import { VehicleNoticeBanner } from '@/components/vehicles/VehicleNoticeBanner'
import { useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { Customer, Vehicle } from '@/api/types'
import { useCustomer, useUpdateCustomer } from '@/api/customers'
import { useCreateWorkshopOrder, useRegisterIntake, useWorkshopSearch } from '@/api/workshop'
import { useVehicle } from '@/api/vehicles'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { DiscardGuardDialog } from '@/components/ui/discard-changes-dialog'
import {
  DialogBody,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { OrderPayerChoice } from './OrderPayerChoice'
import { useIntakeOrderPayer } from '@/features/workshop/use-order-payer-choice'
import { PickerlOtherSiteConfirm } from './PickerlOtherSiteConfirm'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  buildIntakeValuesPayload,
  type UnreadableReadings,
  canSubmitOrder,
  emptyCustomerForm,
  emptyVehicleForm,
} from '@/features/workshop/intake-form'
import type {
  IntakeCustomerMode,
  IntakeTab,
  NewCustomerForm,
  NewVehicleForm,
  OtherSitePickerlOrder,
} from '@/features/workshop/intake-form'
import { buildPlannerSearchResults } from '@/features/workshop/planner/planner-search-results'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { PageLoader } from '@/components/ui/PageLoader'
import { IntakeDialogFooter } from './IntakeDialogFooter'
import { INTAKE_FIELD_IDS } from './intake-field-ids'
import { intakeReasonJump, intakeSubmitReasonText, withLoanerConfirmGate } from './intake-reason-text'
import { RegistrationDocumentIntakeStep } from './RegistrationDocumentIntakeStep'
import { useRegistrationOrderTarget } from './use-registration-order-target'
import { IntakeExistingVehiclePanel, IntakeNewVehiclePanel, IntakeOrderFields } from './workshop-order-intake-panels'
import {
  QuickRegisterCustomerMatch,
  type CustomerMatchCandidate,
  type CustomerMatchChoice,
} from './QuickRegisterCustomerMatch'
import { createOrderWithNoticeTasks, useIntakeNoticeTasks } from '@/features/workshop/use-intake-notice-tasks'
import { useIntakeOwnerAssign } from './use-intake-owner-assign'
import { isPlannedIntake, offersCheckIn, plannedOrderPayload } from '@/features/workshop/intake-planned'
import { IntakeCustomerCompletion } from './IntakeCustomerCompletion'
import { useIntakeCustomerIdentity } from './use-intake-customer-identity'
import { IntakeCommitmentFields, useIntakeCommitments } from './IntakeCommitmentFields'
import { newCustomerCallbackDefault } from '@/features/workshop/intake-commitments'
import { useIntakeLoaner } from '@/features/workshop/intake-loaner'
import { IntakeLoanerSection } from './IntakeLoanerSection'
import { useIntakePickerl } from '@/features/workshop/use-intake-pickerl'
import { IntakePickerlNotice } from './IntakePickerlNotice'
import { ScheduledOrderChoiceField } from './ScheduledOrderChoiceField'
import { useScheduledOrderDecision } from '@/features/workshop/scheduled-order-choice'
import { useOdometerConfirm } from '@/features/workshop/use-odometer-confirm'
import { IntakeOdometerField } from './IntakeOdometerField'
import { IntakeConflictAlert } from './IntakeConflictAlert'
import { IntakeVehicleOrders } from './IntakeVehicleOrders'
import { useIntakeOrderTexts } from '@/features/workshop/intake-order-texts'
import { useIntakeDialogPrefill } from './use-intake-dialog-prefill'
import { useIntakeDiscardInput } from './use-intake-discard-input'
import { useIntakeOrderBlockOverride } from './use-intake-order-block-override'
import { IntakePaymentHint } from '@/components/customers/OverdueInvoicesHint'
import { CustomerBlockOverrideControl } from '@/components/customers/CustomerBlockOverrideControl'
import { submitWorkshopIntakeOrder } from './workshop-order-intake-create'
import { useIntakeOpenOrderConflict } from '@/features/workshop/use-intake-open-order-conflict'
import { describeIntakeCreateError } from './intake-create-error'
import { useIntakeCreateError } from './use-intake-create-error'
import { useSingleFlight } from './use-single-flight'
import { IntakeCreateErrorAlert } from './IntakeCreateErrorAlert'
import { PayerBlockNotice } from './PayerBlockNotice'
import { IntakeWhoPays } from './IntakeWhoPays'
import { useIntakeWhoPays } from '@/features/workshop/use-intake-who-pays'
import { useCreatedOrderToast } from '@/pages/workshop/hooks/useCreatedOrderToast'

type ExistingVehicle = Vehicle & { customer: Customer | null }
type ExistingCustomer = Customer & { vehicles: Vehicle[] }
type IntakeCreatedOrder = { id: string; order_number?: string; tasks?: ReadonlyArray<{ is_pickerl?: boolean }> }

function intakeSubmitLabel(pickerlMode: boolean, needsOdometerConfirmation: boolean, takesOver: boolean) {
  if (pickerlMode) return 'orderIntake.createPickerl'
  if (needsOdometerConfirmation) return 'orderIntake.confirmSubmit'
  return takesOver ? 'orderIntake.takeOrder' : 'orderIntake.createOrder'
}

/** Only the §57a intake has a description; without one the content must not point at a missing description. */
function contentDescriptionProps(pickerlMode: boolean): { 'aria-describedby'?: undefined } {
  return pickerlMode ? {} : { 'aria-describedby': undefined }
}

/** "Fahrzeug annehmen" while an existing appointment is taken over, else "Werkstattauftrag anlegen" (AUT-2626). */
function IntakeDialogTitle({ takesOver }: { takesOver: boolean }) {
  const { t } = useTranslation('workshop')
  return <DialogTitle>{t(takesOver ? 'orderIntake.titleTakeScheduled' : 'orderIntake.title')}</DialogTitle>
}

function IntakeDialogDescription({ pickerlMode }: { pickerlMode: boolean }) {
  const { t } = useTranslation('workshop')
  return pickerlMode ? <DialogDescription>{t('orderIntake.descriptionPickerl')}</DialogDescription> : null
}

interface WorkshopOrderIntakeDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialVehicleId?: string
  /** Entry point context: opens on this tab (new vehicle starts with a new customer). */
  initialTab?: IntakeTab
  initialSearch?: string
  /** With the new-vehicle tab: register the vehicle for this existing customer (AUT-1944). */
  initialCustomerId?: string
  pickerlMode?: boolean
  /** Opened from this appointment (SCHEDULED order): it is taken over, never a second order (AUT-2626). */
  scheduledOrderId?: string
  /** Annahme page: a created order opens the vehicle check-in; "Check-in später" keeps the page (AUT-1952). */
  offerCheckIn?: boolean
  /** Order list: a created order keeps the list open (no navigation) and `onOrderCreated` refreshes it. */
  listCreateMode?: boolean
  onOrderCreated?: (orderId: string) => void
}

export function WorkshopOrderIntakeDialog({
  open,
  onOpenChange,
  initialVehicleId,
  initialTab,
  initialSearch,
  initialCustomerId,
  pickerlMode = false,
  scheduledOrderId,
  offerCheckIn = false,
  listCreateMode = false,
  onOrderCreated,
}: WorkshopOrderIntakeDialogProps) {
  const { t } = useTranslation('workshop')
  const [workshopNamespaceReady, setWorkshopNamespaceReady] = useState(() =>
    i18n.hasResourceBundle(i18n.language, 'workshop'),
  )
  const navigate = useNavigate()
  const createOrder = useCreateWorkshopOrder()
  const registerIntake = useRegisterIntake()
  const updateCustomer = useUpdateCustomer()

  const [activeTab, setActiveTab] = useState<IntakeTab>('existing')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [selectedVehicle, setSelectedVehicle] = useState<ExistingVehicle | null>(null)
  const [selectedCustomer, setSelectedCustomer] = useState<ExistingCustomer | null>(null)
  const [customerMode, setCustomerMode] = useState<IntakeCustomerMode>('existing')
  const [newVehicle, setNewVehicle] = useState<NewVehicleForm>(emptyVehicleForm)
  const [newCustomer, setNewCustomer] = useState<NewCustomerForm>(emptyCustomerForm)
  const [odometer, setOdometer] = useState('')
  const [fuelLevel, setFuelLevel] = useState('')
  const [unreadable, setUnreadable] = useState<UnreadableReadings>({})
  const [otherSiteOrder, setOtherSiteOrder] = useState<OtherSitePickerlOrder | null>(null)
  const [customerMatch, setCustomerMatch] = useState<CustomerMatchCandidate | null>(null)
  const { createError, fuelError, clearCreateError, clearFuelError, showCreateError } = useIntakeCreateError()
  const openOrders = useIntakeOpenOrderConflict()
  // The banner shows for any selected vehicle; the task checkboxes only on the existing-vehicle tab.
  const noticeTasks = useIntakeNoticeTasks(selectedVehicle?.id, activeTab === 'existing')
  const registration = useRegistrationOrderTarget()
  // The vehicle the order is created for without registering one: picked, or confirmed from the Zulassungsschein.
  const orderVehicle = activeTab === 'registration-document' ? registration.vehicle : selectedVehicle
  const pickerl = useIntakePickerl({ tab: activeTab, pickerlMode, vehicle: orderVehicle })
  const ownerAssign = useIntakeOwnerAssign(selectedVehicle, setSelectedVehicle)
  // The callback number is prefilled from the customer the order will belong to (AUT-1962), also a new one (AUT-3928).
  const commitmentCustomerId = pickerlMode
    ? ''
    : ((activeTab !== 'new-vehicle' ? orderVehicle?.customer?.id : customerMode === 'existing' ? selectedCustomer?.id : undefined) ?? '')
  const typedPhone = newCustomerCallbackDefault(activeTab, customerMode, newCustomer.phone)
  const commitments = useIntakeCommitments(commitmentCustomerId, typedPhone)
  // Only an existing vehicle can have an appointment to take over; the §57a intake needs the same decision (AUT-1955).
  const existingVehicleId = activeTab !== 'new-vehicle' ? (orderVehicle?.id ?? '') : ''
  const decision = useScheduledOrderDecision(existingVehicleId, scheduledOrderId)
  const loaner = useIntakeLoaner(commitments, decision)
  // AUT-2836: with a future appointment the car is not here yet: planned order, no km or fuel, no check-in.
  const planned = isPlannedIntake({ appointment: commitments.appointment, tab: activeTab, takesOver: decision.takesOver, pickerlMode })
  const checkInOffered = offersCheckIn(offerCheckIn, planned)
  const texts = useIntakeOrderTexts(decision, existingVehicleId, { pickerlMode, initialVehicleId })
  const odometerConfirm = useOdometerConfirm(odometer, open && !pickerlMode ? existingVehicleId : '')
  const blockOverride = useIntakeOrderBlockOverride({
    activeTab,
    customerMode,
    vehicleCustomer: orderVehicle?.customer,
    selectedCustomer,
    orderVehicle,
    scheduledOrderId,
  })
  const identity = useIntakeCustomerIdentity({
    activeTab,
    customerMode,
    activeCustomer: blockOverride.activeCustomer,
    newCustomer,
  })
  // Counts attempts and resets, so a request that finishes after the dialog was reset cannot store its conflict.
  const attemptRef = useRef(0)
  const initialVehicleQuery = useVehicle<ExistingVehicle>(initialVehicleId ?? '')
  const [foundVehicleId, setFoundVehicleId] = useState('')
  const foundVehicleQuery = useVehicle<ExistingVehicle>(foundVehicleId)

  useEffect(() => {
    if (!open || workshopNamespaceReady) return
    void ensureNamespaceLoaded('workshop').then(() => setWorkshopNamespaceReady(true))
  }, [open, workshopNamespaceReady])

  useIntakeDialogPrefill({ open, initialTab, initialSearch, setActiveTab, setCustomerMode, setNewVehicle, setNewCustomer })

  const initialCustomerQuery = useCustomer<ExistingCustomer>(open && initialTab === 'new-vehicle' ? (initialCustomerId ?? '') : '')
  useEffect(() => {
    const customer = initialCustomerQuery.data
    if (!open || !customer) return
    setCustomerMode('existing')
    setSelectedCustomer(customer)
    setSearch(formatCustomerName(customer))
  }, [open, initialCustomerQuery.data])

  useEffect(() => {
    if (!open || !initialVehicleQuery.data) return
    setActiveTab('existing')
    setSelectedVehicle(initialVehicleQuery.data)
    setSearch(initialVehicleQuery.data.plate ?? '')
  }, [open, initialVehicleQuery.data])

  // A new vehicle's VIN already exists: continue with that vehicle on the existing-vehicle tab.
  useEffect(() => {
    if (!open || !foundVehicleQuery.data) return
    setActiveTab('existing')
    setSelectedVehicle(foundVehicleQuery.data)
    setSearch(foundVehicleQuery.data.plate ?? '')
    setFoundVehicleId('')
  }, [open, foundVehicleQuery.data])

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 250)
    return () => clearTimeout(timer)
  }, [search])

  const discardInput = useIntakeDiscardInput({ initialTab, initialSearch })

  const resetDialogState = () => {
    attemptRef.current += 1
    discardInput.resetInnerInput()
    setSearch('')
    setDebouncedSearch('')
    setSelectedVehicle(null)
    setFoundVehicleId('')
    setSelectedCustomer(null)
    setCustomerMode('existing')
    setActiveTab('existing')
    setNewVehicle(emptyVehicleForm())
    setNewCustomer(emptyCustomerForm())
    setOdometer('')
    odometerConfirm.reset()
    setFuelLevel('')
    setUnreadable({})
    texts.reset()
    blockOverride.reset()
    identity.reset()
    noticeTasks.reset()
    pickerl.reset()
    loaner.setRequested(false)
    payer.reset()
    whoPays.reset()
    commitments.reset()
    openOrders.reset()
    clearCreateError()
  }

  const handleDialogOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      resetDialogState()
    }
    onOpenChange(nextOpen)
  }

  const { data: searchData, isLoading } = useWorkshopSearch(debouncedSearch)
  const searchResults = useMemo(() => buildPlannerSearchResults(searchData), [searchData])
  const customers = searchData?.data?.customers ?? []

  /** "Neues Fahrzeug" of a found customer without a car: the create tab opens with this customer chosen (AUT-4824). */
  const startNewVehicleFor = (customer: Customer) => {
    // Rendered at once, so the first vehicle field exists and can take the focus.
    flushSync(() => {
      setSelectedVehicle(null)
      setCustomerMode('existing')
      setSelectedCustomer({ ...customer, vehicles: [] })
      setActiveTab('new-vehicle')
    })
    document.getElementById(INTAKE_FIELD_IDS.vin)?.focus()
  }

  const checkInLaterRef = useRef(false)
  const createdToast = useCreatedOrderToast(listCreateMode)

  function openCreatedOrder(orderId: string, message: string, orderNumber?: string) {
    const later = checkInOffered && checkInLaterRef.current
    const orderPath = `/workshop/orders/${orderId}`
    createdToast.show({ orderId, orderNumber, message, later })
    handleDialogOpenChange(false)
    if (listCreateMode) {
      onOrderCreated?.(orderId)
      return
    }
    if (later) return
    const checkIn = checkInOffered || activeTab === 'registration-document'
    navigate(checkIn ? APP_ROUTE_PATHS.workshopOrderCheckIn.replace(':id', orderId) : orderPath)
  }

  function handleOpenExistingOrder(orderId: string) {
    handleDialogOpenChange(false)
    navigate(`/workshop/orders/${orderId}`)
  }

  const payer = useIntakeOrderPayer(activeTab, decision.takesOver, orderVehicle, blockOverride.payer.otherPayer)

  const whoPays = useIntakeWhoPays(orderVehicle?.id, { open, hidden: pickerlMode, decision })

  const orderPayload = {
    ...payer.payload,
    ...whoPays.payload,
    ...buildIntakeValuesPayload(odometer, fuelLevel, pickerlMode, unreadable),
    ...plannedOrderPayload(planned),
    ...texts.payload,
    ...blockOverride.overridePayload,
    ...pickerl.payload,
  }

  const formSignature = JSON.stringify([newVehicle, newCustomer, customerMode, selectedCustomer?.id ?? null])
  // Editing the form drops the email-match prompt, so a retry never resends stale values.
  useEffect(() => setCustomerMatch(null), [formSignature])

  const singleFlight = useSingleFlight()

  async function handleCreateOrder(
    customerChoice?: CustomerMatchChoice,
    confirmPickerlOtherSite = false,
    checkInLater = checkInLaterRef.current,
  ) {
    if (singleFlight.isBusy()) return
    checkInLaterRef.current = checkInLater
    openOrders.hide()
    setOtherSiteOrder(null)
    setCustomerMatch(null)
    clearCreateError()
    const scheduledDecision = decision.resolve()
    if (!scheduledDecision) return
    const commitment = pickerlMode ? {} : commitments.build()
    if (!commitment) return
    if (odometerConfirm.confirmIfNeeded()) return
    attemptRef.current += 1
    const attempt = attemptRef.current
    await singleFlight.run(() => submitWorkshopIntakeOrder({
      activeTab,
      selectedVehicle: orderVehicle,
      selectedCustomer,
      customerMode,
      newVehicle,
      newCustomer,
      orderPayload: { ...orderPayload, ...scheduledDecision, ...commitment, ...openOrders.payload() },
      acceptedOrderMessage: (orderNumber) =>
        decision.takesOver ? t('orderIntake.toastOrderTaken', { orderNumber }) : undefined,
      pickerlMode,
      isCurrentAttempt: () => attempt === attemptRef.current,
      formSignature,
      customerChoice,
      confirmPickerlOtherSite,
      messages: {
        selectVehicle: t('orderIntake.toastSelectVehicle'),
        selectCustomer: t('orderIntake.toastSelectCustomer'),
        noCustomerLinked: t('orderIntake.toastNoCustomerLinked'),
        pickerlOpened: t('orderIntake.toastPickerlOpened'),
        orderCreated: t('orderIntake.toastOrderCreated'),
        createFailed: t('orderIntake.toastCreateFailed'),
        phoneSaveFailed: t('quickRegister.phoneSaveFailed'),
      },
      updateCustomerPhone: (id, phone) => updateCustomer.mutateAsync({ id, data: { phone } }),
      registerVehicle: (payload) => registerIntake.mutateAsync(payload) as Promise<ExistingVehicle>,
      createOrder: async (payload) => {
        let order: IntakeCreatedOrder
        try {
          const create: (values: typeof payload) => Promise<IntakeCreatedOrder> =
            activeTab === 'registration-document' ? registration.createOrder : createOrder.mutateAsync
          order = await createOrderWithNoticeTasks(create, noticeTasks.attach)(payload)
          createdToast.remember(order)
          pickerl.report(order)
        } catch (error) {
          decision.refetchOnDecisionRequired(error)
          throw error
        }
        await payer.remember()
        await loaner.book(order.id, payload.customerId, t('orderIntake.loaner.bookFailed'))
        return order
      },
      notify: {
        toastSuccess: (message) => toast.success(message),
        onNavigateCreated: (orderId, message, orderNumber) => openCreatedOrder(orderId, message, orderNumber),
        toastError: (message) => toast.error(message),
        onVehicleExists: setFoundVehicleId,
        onConflict: openOrders.show,
        onOtherSitePickerlOrder: setOtherSiteOrder,
        onCustomerMatch: setCustomerMatch,
        // An attempt the user cancelled must not leave its reason in a reopened dialog.
        onCreateFailed: (error) =>
          attempt === attemptRef.current &&
          // The blocked payer has its own notice.
          (blockOverride.payer.capture(error) ||
            showCreateError(
              describeIntakeCreateError(error, {
                createFailed: t('orderIntake.toastCreateFailed'),
                fuelLevel: t('orderIntake.errors.fuelLevel'),
              }),
            )),
      },
    }))
  }

  const submitInput = {
    tab: activeTab,
    selectedVehicleId: orderVehicle?.id,
    selectedVehicleCustomerId: orderVehicle?.customer?.id,
    newVehicle,
    newCustomer,
    customerMode,
    selectedCustomerId: selectedCustomer?.id,
    odometer,
    fuelLevel,
    pickerlMode,
    planned,
    unreadable,
    customerIncomplete: identity.incomplete,
  }
  const canSubmit = canSubmitOrder(submitInput)
  const pending = createOrder.isPending || registerIntake.isPending || noticeTasks.attaching || loaner.pending || registration.pending
  const submitDisabled = !canSubmit || blockOverride.preventsSubmit
  // A blocked customer without owner rights is not user-fixable here (needs the owner), so no reason line.
  const idleReason = intakeSubmitReasonText(t, submitInput, blockOverride.preventsSubmit && blockOverride.isOwner, identity.blockedReason)
  // While the server has not answered, the button says so under itself (AUT-2480).
  const submitReason = pending ? t('orderIntake.reason.creating') : idleReason
  const submit = withLoanerConfirmGate(t, { disabled: submitDisabled, reason: submitReason }, loaner.confirmMissing)

  const readDiscardInput = () =>
    discardInput.read({
      newVehicle,
      newCustomer,
      odometer,
      fuelLevel,
      unreadable,
      commitmentsChanged: commitments.changed,
      textsChanged: texts.changed,
      loanerRequested: loaner.requested,
      payerChanged: payer.changed,
      whoPaysChanged: whoPays.changed,
      blockOverride: blockOverride.overrideEnabled,
      blockOverrideReason: blockOverride.overrideReason,
      payerBlockOtherPayer: blockOverride.payer.otherPayer,
      payerBlockOverride: blockOverride.payer.override.overrideEnabled,
      payerBlockOverrideReason: blockOverride.payer.override.overrideReason,
    })

  return (
    <DiscardGuardDialog
      isOpen={open}
      onOpenChange={handleDialogOpenChange}
      extras={readDiscardInput}
      // AUT-4044: closing a running create would still create the order and then jump to it.
      isLocked={singleFlight.isBusy}
      fullScreenOnPhone
      className="flex flex-col overflow-hidden sm:max-w-4xl"
      {...contentDescriptionProps(pickerlMode)}
    >
        {open && !workshopNamespaceReady ? (
          <PageLoader />
        ) : (
          <>
        <DialogHeader className="shrink-0">
          <IntakeDialogTitle takesOver={decision.takesOver} />
          <IntakeDialogDescription pickerlMode={pickerlMode} />
        </DialogHeader>

        <DialogBody className="space-y-4">
          {selectedVehicle?.id ? <VehicleNoticeBanner vehicleId={selectedVehicle.id} taskSelection={noticeTasks.selection} /> : null}
          <IntakePickerlNotice {...pickerl.notice} />
          <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as IntakeTab)}>
            {!pickerlMode ? (
              <TabsList className="grid h-auto w-full grid-cols-1 sm:inline-flex sm:h-9 sm:w-auto">
                <TabsTrigger value="existing">
                  {t('orderIntake.tabExisting')}
                </TabsTrigger>
                <TabsTrigger value="new-vehicle">
                  {t('orderIntake.tabNewVehicle')}
                </TabsTrigger>
                <TabsTrigger value="registration-document">
                  {t('orderIntake.tabRegistration')}
                </TabsTrigger>
              </TabsList>
            ) : null}

            <TabsContent value="existing" className="space-y-4">
              <IntakeExistingVehiclePanel
                t={t}
                search={search}
                onSearchChange={setSearch}
                isLoading={isLoading}
                settled={search === debouncedSearch}
                results={searchResults}
                selectedVehicle={selectedVehicle}
                onSelectVehicle={setSelectedVehicle}
                onNewVehicleFor={pickerlMode ? undefined : startNewVehicleFor}
                onAssignOwner={ownerAssign.onAssignOwner}
              />
            </TabsContent>

            <TabsContent value="new-vehicle" className="space-y-4">
              <IntakeNewVehiclePanel
                t={t}
                newVehicle={newVehicle}
                onVehicleChange={setNewVehicle}
                customerMode={customerMode}
                onCustomerModeChange={setCustomerMode}
                search={search}
                onSearchChange={setSearch}
                customers={customers}
                selectedCustomer={selectedCustomer}
                onSelectCustomer={setSelectedCustomer}
                newCustomer={newCustomer}
                onCustomerChange={setNewCustomer}
              />
            </TabsContent>

            <TabsContent value="registration-document" className="space-y-3">
              <p className="text-sm text-muted-foreground">{t('orderIntake.registrationHint')}</p>
              <div onChange={discardInput.markInnerInput}>
                <RegistrationDocumentIntakeStep
                  onTargetChange={registration.setTarget}
                  onContinueCheckIn={(orderId) => {
                    handleDialogOpenChange(false)
                    navigate(APP_ROUTE_PATHS.workshopOrderCheckIn.replace(':id', orderId))
                  }}
                />
              </div>
            </TabsContent>
          </Tabs>

          <IntakeVehicleOrders vehicleId={existingVehicleId} problem={texts.issue.value} allowAddTask={!pickerlMode} askedAppointment={decision.order} onOpenOrder={handleOpenExistingOrder} />

          <IntakePaymentHint customer={blockOverride.activeCustomer} />

          <div className="empty:hidden" onChange={discardInput.markInnerInput}>
            <IntakeCustomerCompletion customer={identity.customer} missing={identity.missing} onCompleted={identity.markCompleted} />
          </div>

          {whoPays.recipient ? null : <OrderPayerChoice state={payer} />}

          <IntakeWhoPays state={whoPays} customerId={orderVehicle?.customer?.id} />

          <IntakeOrderFields
            t={t}
            odometerField={
              <IntakeOdometerField
                value={odometer}
                onChange={setOdometer}
                last={odometerConfirm.last}
                warning={odometerConfirm.warning}
                confirmed={odometerConfirm.confirmed}
                required={!planned}
                unreadable={unreadable.odometer}
                onUnreadableChange={(checked) => {
                  setUnreadable((current) => ({ ...current, odometer: checked }))
                  setOdometer('')
                }}
              />
            }
            fuelLevel={fuelLevel}
            fuelUnreadable={unreadable.fuel === true}
            onFuelUnreadableChange={(checked) => {
              setUnreadable((current) => ({ ...current, fuel: checked }))
              setFuelLevel('')
              clearFuelError()
            }}
            notes={texts.issue.value}
            internalNote={texts.note.value}
            onInternalNoteChange={texts.note.change}
            fuelError={fuelError}
            onFuelLevelChange={(value) => {
              setFuelLevel(value)
              clearFuelError()
            }}
            onNotesChange={texts.issue.change}
            showIntakeValues={!pickerlMode}
            valuesRequired={!planned}
          />
          {pickerlMode ? null : <IntakeCommitmentFields commitments={commitments} />}

          {blockOverride.blockedForOrders && blockOverride.activeCustomer ? (
            <CustomerBlockOverrideControl
              blockLevel={blockOverride.activeCustomer.block_level}
              blockReason={blockOverride.activeCustomer.block_reason}
              isOwner={blockOverride.isOwner}
              overrideEnabled={blockOverride.overrideEnabled}
              onOverrideEnabledChange={blockOverride.setOverrideEnabled}
              overrideReason={blockOverride.overrideReason}
              onOverrideReasonChange={blockOverride.setOverrideReason}
            />
          ) : null}

          <PayerBlockNotice block={blockOverride.payer} />

          <ScheduledOrderChoiceField decision={decision} />

          {!pickerlMode && !listCreateMode ? <IntakeLoanerSection loaner={loaner} /> : null}

          <QuickRegisterCustomerMatch
            candidate={customerMatch}
            entered={{ email: newCustomer.email, phone: newCustomer.phone }}
            disabled={pending}
            onChoose={handleCreateOrder}
          />

          <PickerlOtherSiteConfirm
            order={otherSiteOrder}
            vehicleId={selectedVehicle?.id}
            pending={createOrder.isPending}
            onConfirm={() => handleCreateOrder(undefined, true)}
          />

          <IntakeCreateErrorAlert error={createError} onRetry={() => handleCreateOrder(undefined, false)} />

          <IntakeConflictAlert conflict={openOrders.visible({ tab: activeTab, selectedVehicleId: orderVehicle?.id, formSignature })} onOpenOrder={handleOpenExistingOrder} pending={pending} onConfirm={(ids) => openOrders.confirm(ids, handleCreateOrder)} />
        </DialogBody>

        <IntakeDialogFooter
          offerCheckIn={checkInOffered}
          pending={pending}
          submitDisabled={submit.disabled}
          submitReason={submit.reason}
          onReasonClick={intakeReasonJump(submitInput, pending)}
          submitLabel={t(intakeSubmitLabel(pickerlMode, odometerConfirm.needsConfirm, decision.takesOver))}
          onCreate={() => handleCreateOrder(undefined, false, false)}
          onCheckInLater={() => handleCreateOrder(undefined, false, true)}
        />
          </>
        )}
      {ownerAssign.assignDialog}
    </DiscardGuardDialog>
  )
}

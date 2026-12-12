import * as React from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS, executeEntityAction, findEntityActionById } from '@/features/actions/entity-action'
import { useActionAccess } from '@/features/actions/use-action-access'
import type { Access } from '@/access/access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import {
  LISTING_EXPORT_ASSERTION_FIELDS,
  listVehicleListingActions,
  listingAssertionValues,
  listingActionChildId,
  listingChannelActionId,
  type ListingExportAssertionKey,
  type VehicleListingActionContext,
  type VehicleListingActionDefinition,
  type VehicleListingActionRecord,
} from '@/features/actions/vehicle-listing-actions'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { DocumentSaveIndicator } from '@/components/document-save/DocumentSaveIndicator'
import { useDebouncedAutoSave } from '@/hooks/useDebouncedAutoSave'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatCurrency } from '@/lib/format'
import { getErrorCode, getErrorStatus } from '@/lib/error-utils'
import { generateId } from '@/lib/id'
import { useVehicleStockDetail } from '@/api/vehicle-stock'
import { selectEffectiveCapabilities, useAuthSession } from '@/api/auth-session'
import { visibleListingChannels } from './listing-channel-visibility'
import {
  useCreateVehicleListing,
  usePatchVehicleListing,
  usePatchVehicleListingChannel,
  useVehicleListing,
  useVehicleListingValidation,
  vehicleListingKeys,
  type VehicleListingDto,
} from '@/api/vehicle-listing'
import {
  useReplaceVehicleEquipment,
  useVehicleEquipmentAssignment,
  useVehicleEquipmentOptions,
  type VehicleEquipmentAssertion,
} from '@/api/vehicle-equipment'
import { useVehicleStockPhotos } from '@/api/vehicle-stock-photos'
import {
  draftToPatchPayload,
  draftsEqual,
  listingToDraft,
  type ListingDraft,
} from '@/features/vehicle-stock/listing/listing-draft'
import { ListingFieldErrors } from '@/features/vehicle-stock/listing/ListingFieldErrors'
import { mergeChannelValidationIssues } from '@/features/vehicle-stock/listing/listing-field-issues'
import { ListingChannelTabs } from '@/features/vehicle-stock/listing/ListingChannelTabs'
import { ListingPriceConfirmations } from '@/features/vehicle-stock/listing/ListingPriceConfirmations'
import { parseListingGrossPrice } from '@/features/vehicle-stock/listing/listing-price'
import {
  getListingFieldIssuesFromError,
  translateListingErrorCode,
  translateListingIssue,
} from '@/features/vehicle-stock/listing/listing-issue-i18n'
import { PageHeader } from '@/components/layout/PageHeader'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Textarea } from '@/components/ui/textarea'

function resolveReceivedPurchaseId(
  purchases: Array<{ id: string; status: string }> | undefined,
): string | null {
  const received = purchases?.find((row) => row.status === 'RECEIVED')
  return received?.id ?? null
}

type ListingActionProps = {
  definitions: VehicleListingActionDefinition[]
  record: VehicleListingActionRecord
  runContext: VehicleListingActionContext
  access: Access
}

const ASSERTION_BUTTONS = [
  { segment: 'present', value: true },
  { segment: 'absent', value: false },
  { segment: 'unset', value: null },
] as const

const EQUIPMENT_BUTTONS = [
  { segment: 'present', value: true, assertion: 'PRESENT' },
  { segment: 'absent', value: false, assertion: 'ABSENT' },
  { segment: 'unset', value: null, assertion: null },
] as const

function assertionVariant(current: boolean | null, value: boolean | null) {
  if (current !== value) return value === null ? 'ghost' : 'outline'
  return value === null ? 'secondary' : 'default'
}

function TriStateAssertion({
  label,
  value,
  actions,
  assertionKey,
  issues,
  field,
  presentLabel,
  absentLabel,
  unsetLabel,
}: {
  label: string
  presentLabel: string
  absentLabel: string
  unsetLabel: string
  value: boolean | null
  actions: ListingActionProps
  assertionKey: ListingExportAssertionKey
  issues: Array<{ field: string; message: string }>
  field: string
}) {
  const texts = { present: presentLabel, absent: absentLabel, unset: unsetLabel }
  const parentId = listingActionChildId(ENTITY_ACTION_IDS.vehicleListingExportAssertion, assertionKey)
  return (
    <div className="space-y-1 rounded-md border p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        <div className="flex gap-1">
          {ASSERTION_BUTTONS.map((state) => (
            <RegistryActionByIdButton
              key={state.segment}
              {...actions}
              actionId={`${parentId}.${state.segment}`}
              size="sm"
              showIcon={false}
              label={texts[state.segment]}
              variant={assertionVariant(value, state.value)}
              aria-pressed={value === state.value}
              aria-label={`${label}: ${texts[state.segment]}`}
            />
          ))}
        </div>
      </div>
      <ListingFieldErrors issues={issues} field={field} />
    </div>
  )
}

function listingToastDescription(
  t: ReturnType<typeof useTranslation<'vehicleStock'>>['t'],
  error: unknown,
): string {
  const fieldIssues = getListingFieldIssuesFromError(error)
  if (fieldIssues.length > 0) {
    return fieldIssues.map((issue) => translateListingIssue(t, issue)).join(' ')
  }
  return translateListingErrorCode(t, getErrorCode(error))
}

export default function VehicleListingEditorPage() {
  const capabilities = selectEffectiveCapabilities(useAuthSession().data)
  const { vehicleId = '' } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { t, i18n } = useTranslation('vehicleStock')
  const access = useActionAccess()

  React.useEffect(() => {
    void ensureNamespaceLoaded('vehicleStock')
  }, [])

  const { data: vehicle, isLoading: vehicleLoading } = useVehicleStockDetail(vehicleId)
  const listingQuery = useVehicleListing(vehicleId)
  const createListing = useCreateVehicleListing(vehicleId)
  const patchListing = usePatchVehicleListing(vehicleId)
  const patchChannel = usePatchVehicleListingChannel(vehicleId)
  const validationQuery = useVehicleListingValidation(
    vehicleId,
    Boolean(listingQuery.data),
  )
  const { data: photos = [] } = useVehicleStockPhotos(vehicleId)
  const { data: equipmentOptions = [] } = useVehicleEquipmentOptions()
  const equipmentAssignment = useVehicleEquipmentAssignment(vehicleId)
  const replaceEquipment = useReplaceVehicleEquipment(vehicleId)

  const revisionRef = React.useRef(1)
  const [draft, setDraft] = React.useState<ListingDraft | null>(null)
  const [savedDraft, setSavedDraft] = React.useState<ListingDraft | null>(null)
  const [revisionConflict, setRevisionConflict] = React.useState(false)
  const [creatingListing, setCreatingListing] = React.useState(false)
  const [createFailed, setCreateFailed] = React.useState(false)
  const createAttemptedRef = React.useRef(false)
  const pendingCreateIdRef = React.useRef<string | null>(null)
  const stockPurchaseId = resolveReceivedPurchaseId(
    vehicle?.purchases as Array<{ id: string; status: string }> | undefined,
  )

  const applyListing = React.useCallback((listing: VehicleListingDto) => {
    revisionRef.current = listing.revision
    const nextDraft = listingToDraft(listing)
    setDraft(nextDraft)
    setSavedDraft(nextDraft)
    setRevisionConflict(false)
  }, [])

  React.useEffect(() => {
    if (!listingQuery.data || draft !== null) {
      return
    }
    applyListing(listingQuery.data)
  }, [applyListing, draft, listingQuery.data])

  const runCreateListing = React.useCallback(() => {
    if (!stockPurchaseId || createListing.isPending) {
      return
    }
    const createId = pendingCreateIdRef.current ?? generateId()
    pendingCreateIdRef.current = createId
    setCreateFailed(false)
    setCreatingListing(true)
    void createListing
      .mutateAsync({
        id: createId,
        expected_stock_purchase_id: stockPurchaseId,
      })
      .then(applyListing)
      .catch(() => {
        setCreateFailed(true)
        toast.error(t('listing.createError.title'), {
          description: t('listing.createError.description'),
        })
      })
      .finally(() => setCreatingListing(false))
  }, [applyListing, createListing, stockPurchaseId, t])

  React.useEffect(() => {
    if (
      !vehicleId ||
      !stockPurchaseId ||
      !listingQuery.isSuccess ||
      listingQuery.data !== null ||
      createAttemptedRef.current ||
      creatingListing ||
      createListing.isPending ||
      createFailed
    ) {
      return
    }
    createAttemptedRef.current = true
    runCreateListing()
  }, [
    createFailed,
    createListing.isPending,
    creatingListing,
    listingQuery.data,
    listingQuery.isSuccess,
    runCreateListing,
    stockPurchaseId,
    vehicleId,
  ])

  const save = React.useCallback(
    async (snapshot: ListingDraft, signal: AbortSignal) => {
      if (signal.aborted) return
      const updated = await patchListing.mutateAsync(
        draftToPatchPayload(snapshot, revisionRef.current),
      )
      revisionRef.current = updated.revision
      setSavedDraft(listingToDraft(updated))
      setRevisionConflict(false)
    },
    [patchListing],
  )

  const { saveStatus, triggerAutoSave, clearPendingSave, abortInFlightSave } =
    useDebouncedAutoSave({
      enabled: Boolean(draft) && !revisionConflict && Boolean(listingQuery.data),
      save,
      shouldSave: (snapshot) =>
        savedDraft !== null &&
        !draftsEqual(snapshot, savedDraft) &&
        parseListingGrossPrice(snapshot.price_gross_eur).valid,
      onError: (error) => {
        if (getErrorStatus(error) === 409) {
          setRevisionConflict(true)
        }
        toast.error(t('listing.errors.saveFailed'), {
          description: listingToastDescription(t, error),
        })
      },
    })

  const updateDraft = React.useCallback(
    (patch: Partial<ListingDraft>) => {
      setDraft((current) => {
        if (!current) return current
        const next = { ...current, ...patch }
        void triggerAutoSave(next)
        return next
      })
    },
    [triggerAutoSave],
  )

  const refreshFromServer = React.useCallback(async () => {
    clearPendingSave()
    abortInFlightSave()
    const result = await listingQuery.refetch()
    if (result.data) {
      applyListing(result.data)
    }
  }, [abortInFlightSave, applyListing, clearPendingSave, listingQuery])

  const validationChannels = validationQuery.data?.channels ?? []
  const mobileIssues = mergeChannelValidationIssues(validationChannels, 'MOBILE_DE')

  const equipmentSelectionMap = React.useMemo(() => {
    const map = new Map<string, VehicleEquipmentAssertion>()
    for (const row of equipmentAssignment.data?.selections ?? []) {
      map.set(row.option.id, row.assertion)
    }
    return map
  }, [equipmentAssignment.data?.selections])

  const setEquipmentAssertion = React.useCallback(async (
    optionId: string,
    assertion: VehicleEquipmentAssertion | null,
  ) => {
    const currentSelections = equipmentAssignment.data?.selections ?? []
    const nextSelections = currentSelections
      .filter((row) => row.option.id !== optionId)
      .map((row) => ({ option_id: row.option.id, assertion: row.assertion }))
    if (assertion) {
      nextSelections.push({ option_id: optionId, assertion })
    }
    try {
      await replaceEquipment.mutateAsync({
        selections: nextSelections,
        free_text_lines:
          equipmentAssignment.data?.free_text_items.map((row) => row.text) ?? [],
      })
    } catch (error) {
      toast.error(t('listing.errors.equipmentFailed'), {
        description: listingToastDescription(t, error),
      })
    }
  }, [equipmentAssignment.data, replaceEquipment, t])

  const orderedListingPhotos = React.useMemo(() => {
    if (!draft) return []
    const byId = new Map(photos.map((photo) => [photo.id, photo]))
    return draft.photo_ids
      .map((id) => byId.get(id))
      .filter((row): row is NonNullable<typeof row> => Boolean(row))
  }, [draft, photos])

  const excludedPhotos = React.useMemo(() => {
    if (!draft) return photos
    return photos.filter((photo) => !draft.photo_ids.includes(photo.id))
  }, [draft, photos])

  const movePhoto = React.useCallback((mediaId: string, direction: -1 | 1) => {
    if (!draft) return
    const index = draft.photo_ids.indexOf(mediaId)
    if (index < 0) return
    const target = index + direction
    if (target < 0 || target >= draft.photo_ids.length) return
    const nextIds = draft.photo_ids.slice()
    const [removed] = nextIds.splice(index, 1)
    nextIds.splice(target, 0, removed)
    updateDraft({ photo_ids: nextIds })
  }, [draft, updateDraft])

  const togglePhotoIncluded = React.useCallback((mediaId: string) => {
    if (!draft) return
    if (draft.photo_ids.includes(mediaId)) {
      updateDraft({ photo_ids: draft.photo_ids.filter((id) => id !== mediaId) })
      return
    }
    updateDraft({ photo_ids: [...draft.photo_ids, mediaId] })
  }, [draft, updateDraft])

  const setAssertion = React.useCallback(
    (key: ListingExportAssertionKey, value: boolean | null) => {
      const field = LISTING_EXPORT_ASSERTION_FIELDS[key]
      updateDraft({ [field]: value } as Pick<ListingDraft, typeof field>)
    },
    [updateDraft],
  )

  const retryCreate = React.useCallback(() => {
    createAttemptedRef.current = true
    runCreateListing()
  }, [runCreateListing])

  const toggleChannelActive = React.useCallback(async (platform: string, active: boolean) => {
    const localDraft = draft
    const localSaved = savedDraft
    clearPendingSave()
    abortInFlightSave()
    try {
      const updated = await patchChannel.mutateAsync({
        platform,
        payload: {
          expected_revision: revisionRef.current,
          desired_state: active ? 'ACTIVE' : 'INACTIVE',
        },
      })
      revisionRef.current = updated.revision
      queryClient.setQueryData(vehicleListingKeys.detail(vehicleId), updated)
      const serverDraft = listingToDraft(updated)
      if (
        localDraft &&
        localSaved &&
        !draftsEqual(localDraft, localSaved)
      ) {
        setDraft(localDraft)
        setSavedDraft(serverDraft)
        void triggerAutoSave(localDraft)
      } else {
        applyListing(updated)
      }
    } catch (error) {
      toast.error(t('listing.errors.channelFailed'), {
        description: listingToastDescription(t, error),
      })
    }
  }, [abortInFlightSave, applyListing, clearPendingSave, draft, patchChannel, queryClient, savedDraft, t, triggerAutoSave, vehicleId])

  const listingActions = React.useMemo(() => listVehicleListingActions(t), [t])
  const actionRecord = React.useMemo<VehicleListingActionRecord>(
    () => ({
      id: vehicleId,
      revisionConflict,
      loadFailed: listingQuery.isError,
      createFailed: createFailed && !listingQuery.data && !listingQuery.isError,
      validationFailed: validationQuery.isError,
      channels: visibleListingChannels(listingQuery.data?.channels ?? [], capabilities).map((channel) => ({
        platform: channel.platform,
        active: channel.desired_state === 'ACTIVE',
      })),
      listedPhotoIds: orderedListingPhotos.map((photo) => photo.id),
      excludedPhotos: excludedPhotos.map(({ id, width, height }) => ({ id, width, height })),
      equipment: equipmentOptions.map((option) => ({
        id: option.id,
        label: i18n.language.startsWith('en') ? option.label_en : option.label_de,
        assertion: equipmentSelectionMap.get(option.id) ?? null,
      })),
      assertions: listingAssertionValues(draft),
    }),
    [
      capabilities,
      createFailed,
      draft,
      equipmentOptions,
      equipmentSelectionMap,
      excludedPhotos,
      i18n.language,
      listingQuery.data,
      listingQuery.isError,
      orderedListingPhotos,
      revisionConflict,
      validationQuery.isError,
      vehicleId,
    ],
  )
  const { refetch: refetchListing } = listingQuery
  const { refetch: refetchValidation } = validationQuery
  const actionContext = React.useMemo<VehicleListingActionContext>(
    () => ({
      navigate,
      refresh: refreshFromServer,
      retryLoad: () => void refetchListing(),
      retryCreate,
      retryValidation: () => void refetchValidation(),
      movePhoto,
      togglePhoto: togglePhotoIncluded,
      setEquipment: setEquipmentAssertion,
      setAssertion,
      setChannelActive: toggleChannelActive,
    }),
    [
      movePhoto,
      navigate,
      refetchListing,
      refetchValidation,
      refreshFromServer,
      retryCreate,
      setAssertion,
      setEquipmentAssertion,
      toggleChannelActive,
      togglePhotoIncluded,
    ],
  )
  usePublishCurrentRecordActions(
    'vehicle_listing',
    actionRecord,
    listingActions,
    actionContext,
    access,
    t('listing.title'),
  )
  const actionProps: ListingActionProps = {
    definitions: listingActions,
    record: actionRecord,
    runContext: actionContext,
    access,
  }

  const runRegistryAction = (actionId: string) => {
    const action = findEntityActionById(listingActions, actionId, actionRecord, actionContext)
    if (action?.isAllowed(access) && action.isEnabled(actionRecord)) {
      executeEntityAction(action, actionRecord, actionContext)
    }
  }
  const runBack = () => runRegistryAction(ENTITY_ACTION_IDS.vehicleListingBack)
  const runChannelAction = (platform: string, active: boolean) =>
    runRegistryAction(listingChannelActionId(platform, active))

  if (listingQuery.isError) {
    return (
      <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm space-y-3">
        <h2 className="font-medium text-base">{t('listing.loadError.title')}</h2>
        <p className="text-foreground">{t('listing.loadError.description')}</p>
        <RegistryActionByIdButton
          {...actionProps}
          actionId={ENTITY_ACTION_IDS.vehicleListingRetryLoad}
          size="sm"
          variant="default"
          showIcon={false}
        />
      </div>
    )
  }

  if (createFailed && !listingQuery.data) {
    return (
      <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm space-y-3">
        <h2 className="font-medium text-base">{t('listing.createError.title')}</h2>
        <p className="text-foreground">{t('listing.createError.description')}</p>
        <RegistryActionByIdButton
          {...actionProps}
          actionId={ENTITY_ACTION_IDS.vehicleListingRetryCreate}
          size="sm"
          variant="default"
          showIcon={false}
        />
      </div>
    )
  }

  if (vehicleLoading || listingQuery.isLoading || creatingListing) {
    return <DetailSkeleton label={t('listing.loading')} />
  }

  if (!stockPurchaseId) {
    return (
      <Empty>
        <EmptyDescription>{t('listing.noStockCycle')}</EmptyDescription>
      </Empty>
    )
  }

  if (!vehicle || !draft || !listingQuery.data) {
    return <DetailSkeleton label={t('listing.creating')} />
  }

  const listing = listingQuery.data
  const visibleChannels = visibleListingChannels(listing.channels, capabilities)
  const hasUnsavedDraftEdits =
    savedDraft !== null && draft !== null && !draftsEqual(draft, savedDraft)
  const displaySaveStatus =
    hasUnsavedDraftEdits && saveStatus === 'saved' ? 'idle' : saveStatus

  const parsedListingPrice = parseListingGrossPrice(draft.price_gross_eur)
  const pricePreview =
    parsedListingPrice.valid && parsedListingPrice.value !== null
      ? formatCurrency(parsedListingPrice.value)
      : null

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-0"
        leading={
          <Button
            variant="ghost"
            size="icon"
            className="max-sm:min-h-11 max-sm:min-w-11"
            aria-label={t('listing.backToStock')}
            data-action-id={ENTITY_ACTION_IDS.vehicleListingBack}
            onClick={() => runBack()}
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
        }
        title={t('listing.title')}
        description={`${vehicle.year} ${vehicle.make} ${vehicle.model}`}
        actions={<DocumentSaveIndicator status={displaySaveStatus} />}
      />

      {revisionConflict ? (
        <div className="rounded-lg border border-warning/40 bg-warning/10 p-4 text-sm">
          <p className="font-medium">{t('listing.revisionConflict.title')}</p>
          <p className="mt-1 text-foreground">{t('listing.revisionConflict.description')}</p>
          <RegistryActionByIdButton
            {...actionProps}
            actionId={ENTITY_ACTION_IDS.vehicleListingRefresh}
            className="mt-3"
            size="sm"
            variant="default"
            showIcon={false}
          />
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-6">
          <section className="rounded-lg border p-4 space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {t('listing.sections.content')}
            </h2>
            <div>
              <Label htmlFor="listing-description">{t('listing.fields.description')}</Label>
              <Textarea
                id="listing-description"
                className="mt-1 min-h-[120px] w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring"
                value={draft.description}
                onChange={(event) => updateDraft({ description: event.target.value })}
              />
              <ListingFieldErrors issues={mobileIssues} field="listing.description" />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="listing-description-language">
                  {t('listing.fields.descriptionLanguage')}
                </Label>
                <Select
                  value={draft.description_language}
                  onValueChange={(value: 'DE' | 'EN') =>
                    updateDraft({ description_language: value })
                  }
                >
                  <SelectTrigger id="listing-description-language" className="mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="DE">{t('listing.fields.languageDe')}</SelectItem>
                    <SelectItem value="EN">{t('listing.fields.languageEn')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="listing-price">{t('listing.fields.priceGross')}</Label>
                <Input
                  id="listing-price"
                  inputMode="decimal"
                  className="mt-1"
                  value={draft.price_gross_eur}
                  onChange={(event) => updateDraft({ price_gross_eur: event.target.value })}
                  aria-invalid={!parsedListingPrice.valid}
                />
                {!parsedListingPrice.valid ? (
                  <p className="mt-1 text-xs text-destructive">{t('listing.errors.invalidPrice')}</p>
                ) : null}
                <ListingFieldErrors issues={mobileIssues} field="price_gross_eur" />
              </div>
            </div>
            <div>
              <Label htmlFor="listing-vat-display">{t('listing.fields.vatDisplay')}</Label>
              <Select
                value={draft.vat_display || 'unset'}
                onValueChange={(value) =>
                  updateDraft({
                    vat_display: value === 'unset' ? '' : (value as 'STANDARD' | 'MARGIN'),
                  })
                }
              >
                <SelectTrigger id="listing-vat-display" className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unset">{t('listing.fields.vatUnset')}</SelectItem>
                  <SelectItem value="STANDARD">{t('listing.fields.vatStandard')}</SelectItem>
                  <SelectItem value="MARGIN">{t('listing.fields.vatMargin')}</SelectItem>
                </SelectContent>
              </Select>
              <ListingFieldErrors issues={mobileIssues} field="vat_display" />
            </div>
            <ListingPriceConfirmations
              values={draft}
              issues={mobileIssues}
              onChange={updateDraft}
            />
            {typeof listing.price_display?.consumer_hint_de === 'string' &&
            listing.price_display.consumer_hint_de ? (
              <p className="text-xs text-muted-foreground">
                {t('listing.fields.consumerHint')}: {listing.price_display.consumer_hint_de}
              </p>
            ) : null}
            <div>
              <Label htmlFor="listing-portal-category">{t('listing.fields.portalCategory')}</Label>
              <Input
                id="listing-portal-category"
                className="mt-1"
                value={draft.portal_category}
                onChange={(event) => updateDraft({ portal_category: event.target.value })}
              />
              <ListingFieldErrors issues={mobileIssues} field="portal_category" />
            </div>
            <div>
              <Label htmlFor="listing-equipment-free-text">
                {t('listing.fields.equipmentFreeText')}
              </Label>
              <Textarea
                id="listing-equipment-free-text"
                className="mt-1 min-h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm outline-none ring-offset-background focus-visible:ring-2 focus-visible:ring-ring"
                value={draft.equipment_free_text}
                onChange={(event) => updateDraft({ equipment_free_text: event.target.value })}
              />
              <ListingFieldErrors issues={mobileIssues} field="equipment_free_text" />
            </div>
          </section>

          <section className="rounded-lg border p-4 space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {t('listing.sections.exportAssertions')}
            </h2>
            <TriStateAssertion
              label={t('listing.assertions.damageFree')}
              presentLabel={t('listing.equipment.present')}
              absentLabel={t('listing.equipment.absent')}
              unsetLabel={t('listing.equipment.unset')}
              field="export_assertion_damage_free"
              value={draft.export_assertion_damage_free}
              issues={mobileIssues}
              actions={actionProps}
              assertionKey="damageFree"
            />
            <TriStateAssertion
              label={t('listing.assertions.metallic')}
              presentLabel={t('listing.equipment.present')}
              absentLabel={t('listing.equipment.absent')}
              unsetLabel={t('listing.equipment.unset')}
              field="export_assertion_metallic"
              value={draft.export_assertion_metallic}
              issues={mobileIssues}
              actions={actionProps}
              assertionKey="metallic"
            />
            <TriStateAssertion
              label={t('listing.assertions.guarantee')}
              presentLabel={t('listing.equipment.present')}
              absentLabel={t('listing.equipment.absent')}
              unsetLabel={t('listing.equipment.unset')}
              field="export_assertion_guarantee"
              value={draft.export_assertion_guarantee}
              issues={mobileIssues}
              actions={actionProps}
              assertionKey="guarantee"
            />
            <TriStateAssertion
              label={t('listing.assertions.jahreswagen')}
              presentLabel={t('listing.equipment.present')}
              absentLabel={t('listing.equipment.absent')}
              unsetLabel={t('listing.equipment.unset')}
              field="export_assertion_jahreswagen"
              value={draft.export_assertion_jahreswagen}
              issues={mobileIssues}
              actions={actionProps}
              assertionKey="jahreswagen"
            />
            <TriStateAssertion
              label={t('listing.assertions.recommendation')}
              presentLabel={t('listing.equipment.present')}
              absentLabel={t('listing.equipment.absent')}
              unsetLabel={t('listing.equipment.unset')}
              field="export_assertion_recommendation"
              value={draft.export_assertion_recommendation}
              issues={mobileIssues}
              actions={actionProps}
              assertionKey="recommendation"
            />
            <TriStateAssertion
              label={t('listing.assertions.demoVehicle')}
              presentLabel={t('listing.equipment.present')}
              absentLabel={t('listing.equipment.absent')}
              unsetLabel={t('listing.equipment.unset')}
              field="export_assertion_demo_vehicle"
              value={draft.export_assertion_demo_vehicle}
              issues={mobileIssues}
              actions={actionProps}
              assertionKey="demoVehicle"
            />
          </section>

          <section className="rounded-lg border p-4 space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {t('listing.sections.photos')}
            </h2>
            <p className="text-xs text-muted-foreground">{t('listing.sections.photosHint')}</p>
            <ListingFieldErrors issues={mobileIssues} field="images" />
            {photos.length === 0 ? (
              <Empty className="p-4 md:p-4">
                <EmptyDescription>{t('listing.photos.empty')}</EmptyDescription>
              </Empty>
            ) : (
              <ul className="space-y-2">
                {orderedListingPhotos.map((photo, index) => (
                  <li
                    key={photo.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border p-2"
                  >
                    <div className="text-sm">
                      <span className="font-medium">#{index + 1}</span>
                      <span className="text-muted-foreground">
                        {' '}
                        · {photo.width}×{photo.height}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <RegistryActionByIdButton
                        {...actionProps}
                        actionId={listingActionChildId(ENTITY_ACTION_IDS.vehicleListingMovePhotoUp, photo.id)}
                        size="sm"
                        showIcon={false}
                        whenUnavailable="disable"
                        label={t('listing.photos.moveUp')}
                        aria-label={t('listing.photos.moveUpA11y', { position: index + 1 })}
                      />
                      <RegistryActionByIdButton
                        {...actionProps}
                        actionId={listingActionChildId(ENTITY_ACTION_IDS.vehicleListingMovePhotoDown, photo.id)}
                        size="sm"
                        showIcon={false}
                        whenUnavailable="disable"
                        label={t('listing.photos.moveDown')}
                        aria-label={t('listing.photos.moveDownA11y', { position: index + 1 })}
                      />
                      <RegistryActionByIdButton
                        {...actionProps}
                        actionId={listingActionChildId(ENTITY_ACTION_IDS.vehicleListingExcludePhoto, photo.id)}
                        size="sm"
                        variant="secondary"
                        showIcon={false}
                        label={t('listing.photos.exclude')}
                        aria-label={t('listing.photos.exclude')}
                      />
                    </div>
                  </li>
                ))}
                {excludedPhotos.map((photo) => (
                  <li
                    key={photo.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-dashed p-2 opacity-80"
                  >
                    <div className="text-sm text-muted-foreground">
                      <span className="font-medium">—</span>
                      <span>
                        {' '}
                        · {photo.width}×{photo.height}
                      </span>
                    </div>
                    <RegistryActionByIdButton
                      {...actionProps}
                      actionId={listingActionChildId(ENTITY_ACTION_IDS.vehicleListingIncludePhoto, photo.id)}
                      size="sm"
                      showIcon={false}
                      label={t('listing.photos.include')}
                      aria-label={t('listing.photos.include')}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-lg border p-4 space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {t('listing.sections.equipment')}
            </h2>
            <p className="text-xs text-muted-foreground">{t('listing.sections.equipmentHint')}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {equipmentOptions.map((option) => {
                const assertion = equipmentSelectionMap.get(option.id) ?? null
                const label =
                  i18n.language.startsWith('en') ? option.label_en : option.label_de
                return (
                  <div key={option.id} className="rounded border p-2 space-y-2">
                    <p className="text-sm font-medium">{label}</p>
                    <div className="flex gap-1">
                      {EQUIPMENT_BUTTONS.map((state) => (
                        <RegistryActionByIdButton
                          key={state.segment}
                          {...actionProps}
                          actionId={`${listingActionChildId(ENTITY_ACTION_IDS.vehicleListingEquipment, option.id)}.${state.segment}`}
                          size="sm"
                          showIcon={false}
                          label={t(`listing.equipment.${state.segment}`)}
                          variant={assertionVariant(
                            assertion === null ? null : assertion === 'PRESENT',
                            state.value,
                          )}
                          aria-pressed={assertion === state.assertion}
                          aria-label={`${label}: ${t(`listing.equipment.${state.segment}`)}`}
                        />
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          </section>

          <section className="rounded-lg border p-4 space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {t('listing.sections.portals')}
            </h2>
            {validationQuery.isError ? (
              <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm space-y-2">
                <p className="text-destructive">{t('listing.portals.validationLoadError')}</p>
                <RegistryActionByIdButton
                  {...actionProps}
                  actionId={ENTITY_ACTION_IDS.vehicleListingRetryValidation}
                  size="sm"
                  showIcon={false}
                />
              </div>
            ) : null}
            <ListingChannelTabs
              channels={visibleChannels}
              validationChannels={validationChannels}
              validationFailed={validationQuery.isError}
              onToggleActive={runChannelAction}
            />
          </section>

          <section className="rounded-lg border p-4 space-y-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {t('listing.sections.vehicleFields')}
            </h2>
            <ListingFieldErrors issues={mobileIssues} field="vehicle.mileage_km" />
            <ListingFieldErrors issues={mobileIssues} field="vehicle.first_registration" />
            <ListingFieldErrors issues={mobileIssues} field="vehicle.make_model" />
            <ListingFieldErrors issues={mobileIssues} field="vehicle.stock_status" />
            <ListingFieldErrors issues={mobileIssues} field="vehicle.inventory_role" />
            <p className="text-xs text-muted-foreground">{t('listing.vehicleFieldHint')}</p>
            <Link
              className="text-sm text-primary underline"
              to={APP_ROUTE_PATHS.vehicleStockDetail.replace(':vehicleId', vehicleId)}
            >
              {vehicle.make} {vehicle.model}
            </Link>
          </section>
        </div>

        <aside className="rounded-lg border p-4 space-y-3 h-fit">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            {t('listing.sections.preview')}
          </h2>
          <p className="text-xs text-muted-foreground">{t('listing.fields.listingRef')}</p>
          <p className="font-mono text-sm">{listing.listing_ref}</p>
          <p className="text-lg font-semibold">
            {pricePreview ?? t('listing.preview.untitled')}
          </p>
          <p className="text-sm whitespace-pre-wrap">
            {draft.description.trim() || t('listing.preview.noDescription')}
          </p>
          <p className="text-xs text-muted-foreground">
            {t('listing.preview.photoCount', { count: orderedListingPhotos.length })}
          </p>
        </aside>
      </div>
    </div>
  )
}

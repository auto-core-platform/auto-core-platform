import * as React from "react"
import { useTranslation } from "react-i18next"
import { Link, Navigate, useLocation, useParams, useSearchParams } from "react-router-dom"
import { ArrowLeft, Box, ChevronDown, ChevronRight, Folder, Loader2, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { can } from "@/access/access"
import { useAccess } from "@/access/use-access"
import { useAuthSession } from "@/api/auth-session"
import { useRevenueGroups } from "@/api/useFinance"
import { useBrands } from "@/api/brands"
import { buildLocationSeries, MAX_LOCATION_SERIES } from "@/lib/location-series"
import { useLocationTree, useCreateLocation, useDeleteLocation, type StorageLocation, type LocationType } from "@/api/locations"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { RevenueGroupTable } from "@/components/RevenueGroupTable"
import { AddRevenueGroupDialog } from "@/components/AddRevenueGroupDialog"
import { BrandTable } from "@/components/BrandTable"
import { AddBrandDialog } from "@/components/AddBrandDialog"
import { LaborCategoriesTab } from "@/components/labor/LaborCategoriesTab"
import { LaborPriceGroupsSection } from "@/components/labor/LaborPriceGroupsSection"
import { LaborPackagesSection } from "@/components/labor/LaborPackagesSection"
import { PageLoader } from "@/components/ui/PageLoader"
import { EmployeeSettingsTab } from "@/components/settings/EmployeeSettingsTab"
import { BaySettingsTab } from "@/components/settings/BaySettingsTab"
import { WorkshopHoursSettingsPanel } from "@/components/settings/workshop-hours-settings-panel"
import { TeamSettingsTab } from "@/components/settings/TeamSettingsTab"
import { ApiKeysSettingsTab } from "@/components/settings/ApiKeysSettingsTab"
import { WebhooksSettingsTab } from "@/components/settings/WebhooksSettingsTab"
import { ScannerSettingsTab } from "@/components/settings/scanner/ScannerSettingsTab"
import { VoiceTranslationSettingsTab } from "@/components/settings/VoiceTranslationSettingsTab"
import { AuditLogsTab } from "@/components/settings/AuditLogsTab"
import { NotificationsSettingsTab } from "@/components/settings/notifications/NotificationsSettingsTab"
import { LegalEntitiesSettingsTab } from "@/components/settings/LegalEntitiesSettingsTab"
import { SitesSettingsTab } from "@/components/settings/sites-settings-tab"
import { VehicleDataSettingsPanel } from "@/components/settings/vehicle-data-settings-panel"
import { MarginRulesTab } from "@/components/settings/MarginRulesTab"
import { DataImportSettingsTab } from "@/components/settings/data-import/DataImportSettingsTab"
import { CustomFieldsSettingsTab } from "@/components/settings/CustomFieldsSettingsTab"
import { TyreStorageSettingsTab } from "@/components/settings/TyreStorageSettingsTab"
import { OnlineBookingSettingsTab } from "@/components/settings/OnlineBookingSettingsTab"
import { cn } from "@/lib/utils"
import { getErrorMessage } from "@/lib/error-utils"
import { ensureNamespaceLoaded } from "@/lib/i18n"
import { APP_ROUTE_PATHS } from "@/lib/app-route-paths"
import type { Brand } from "@/api/types"
import { FinanceSettingsTab, LockDateAlertDialog, useFinanceSettingsForm } from "./settings-finance-tab"
import {
    getVisibleTabsForSession,
    resolveLegacySettingsRedirect,
    SETTINGS_SECTION_META,
    type SettingsTab,
} from "./settings-page-tabs"
import { SettingsOverview } from "@/components/settings/SettingsOverview"
import { SettingsTabLoadingState } from "@/components/settings/settings-tab-shared"
import { PageHeader } from "@/components/layout/PageHeader"
import { Breadcrumbs } from "@/components/navigation/Breadcrumbs"
import { Empty, EmptyDescription } from "@/components/ui/empty"

// ─── Location Tree Item (reused from former LocationManagement) ────────────
const LocationTreeItem = ({
    location,
    level = 0,
    onDelete
}: {
    location: StorageLocation;
    level?: number;
    onDelete: (id: string) => void;
}) => {
    const { t } = useTranslation(['settings', 'common'])
    const [expanded, setExpanded] = React.useState(true)
    const hasChildren = location.children && location.children.length > 0

    return (
        <div className="select-none">
            <div
                className={cn(
                    "flex items-center gap-2 p-2 hover:bg-muted rounded-md group",
                    level > 0 && "ml-4 border-l-2 border-border"
                )}
            >
                <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    onClick={() => setExpanded(!expanded)}
                    aria-expanded={hasChildren ? expanded : undefined}
                >
                    <span className="flex w-4 shrink-0 items-center gap-1 text-muted-foreground">
                        {hasChildren && (
                            expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />
                        )}
                    </span>

                    {location.type === 'warehouse' ? <Folder className="h-4 w-4 shrink-0 text-info" /> :
                        location.type === 'bin' ? <Box className="h-4 w-4 shrink-0 text-success" /> :
                            <span className="mx-1 h-2 w-2 shrink-0 rounded-full bg-muted-foreground/40" />}

                    <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5 sm:flex-row sm:items-center sm:gap-2">
                        <span className="max-w-full break-normal font-medium text-sm">{location.name}</span>
                        <Badge variant="outline" className="h-5 shrink-0 whitespace-nowrap font-mono text-xs text-muted-foreground transition-colors group-hover:text-foreground sm:ml-2">
                            {location.code}
                        </Badge>
                    </span>
                </button>

                <div className="ml-auto shrink-0 opacity-0 transition-opacity pointer-coarse:opacity-100 hover-capable:group-hover:opacity-100">
                    <Button
                        variant="ghost"
                        size="icon"
                        className="min-h-11 min-w-11 text-destructive hover:text-destructive/80 hover:bg-destructive/10"
                        aria-label={t('storageLocations.deleteAria', { name: location.name, code: location.code })}
                        onClick={(e) => {
                            e.stopPropagation()
                            if (confirm(t('storageLocations.deleteConfirm', { name: location.name }))) {
                                onDelete(location.id)
                            }
                        }}
                    >
                        <Trash2 className="h-3 w-3" />
                    </Button>
                </div>
            </div>

            {expanded && hasChildren && (
                <div className="ml-2">
                    {location.children!.map(child => (
                        <LocationTreeItem key={child.id} location={child} level={level + 1} onDelete={onDelete} />
                    ))}
                </div>
            )}
        </div>
    )
}

// ─── Storage Locations Tab Content ─────────────────────────────────────────
function StorageLocationsTab() {
    const { t } = useTranslation(['settings', 'common'])
    const { data: tree, isLoading, refetch } = useLocationTree()
    const createMutation = useCreateLocation()
    const deleteMutation = useDeleteLocation()

    const [newItem, setNewItem] = React.useState({
        name: '',
        code: '',
        type: 'warehouse' as LocationType,
        parentId: ''
    })
    const [seriesEnabled, setSeriesEnabled] = React.useState(false)
    const [seriesRange, setSeriesRange] = React.useState({ from: '1', to: '50' })
    const isTote = newItem.type === 'staging_tote'

    const handleCreateSeries = async () => {
        const series = buildLocationSeries({
            name: newItem.name,
            code: newItem.code,
            from: seriesRange.from.trim() === '' ? NaN : Number(seriesRange.from),
            to: seriesRange.to.trim() === '' ? NaN : Number(seriesRange.to),
        })
        if (!series.ok) {
            toast.error(t(`storageLocations.series.errors.${series.error}`, { max: MAX_LOCATION_SERIES }))
            return
        }
        let created = 0
        try {
            for (const entry of series.entries) {
                await createMutation.mutateAsync({
                    name: entry.name,
                    code: entry.code,
                    type: newItem.type,
                    parentId: newItem.parentId || undefined,
                })
                created += 1
            }
            toast.success(t('storageLocations.series.created', { count: created }))
            setNewItem({ name: '', code: '', type: 'warehouse', parentId: '' })
            setSeriesEnabled(false)
            setSeriesRange({ from: '1', to: '50' })
            refetch()
        } catch (error: unknown) {
            if (created > 0) refetch()
            const message = getErrorMessage(error, t('storageLocations.toast.createFailed'))
            toast.error(created > 0 ? `${message}. ${t('storageLocations.series.failed', { count: created })}` : message)
        }
    }

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault()
        if (isTote && seriesEnabled) {
            await handleCreateSeries()
            return
        }
        try {
            await createMutation.mutateAsync({
                name: newItem.name,
                code: newItem.code,
                type: newItem.type,
                parentId: newItem.parentId || undefined
            })
            toast.success(t('storageLocations.toast.created'))
            setNewItem({ name: '', code: '', type: 'warehouse', parentId: '' })
            refetch()
        } catch (error: unknown) {
            toast.error(getErrorMessage(error, t('storageLocations.toast.createFailed')))
        }
    }

    const handleDelete = async (id: string) => {
        try {
            await deleteMutation.mutateAsync(id)
            toast.success(t('storageLocations.toast.deleted'))
            refetch()
        } catch (error: unknown) {
            toast.error(getErrorMessage(error, t('storageLocations.toast.deleteFailed')))
        }
    }

    const flatten = (nodes: StorageLocation[], result: StorageLocation[] = []) => {
        nodes.forEach(node => {
            result.push(node)
            if (node.children) flatten(node.children, result)
        })
        return result
    }
    const flatLocations = tree ? flatten(tree) : []
    const warehouses = flatLocations.filter(loc => loc.type === 'warehouse')
    const toteNeedsParent = isTote && !newItem.parentId

    // A staging tote needs a warehouse parent: preselect it when there is exactly one (also once the tree has loaded).
    const onlyWarehouseId = warehouses.length === 1 ? warehouses[0].id : ''
    React.useEffect(() => {
        if (isTote && onlyWarehouseId) {
            setNewItem(prev => (prev.type === 'staging_tote' && !prev.parentId ? { ...prev, parentId: onlyWarehouseId } : prev))
        }
    }, [isTote, onlyWarehouseId])

    return (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="md:col-span-2 space-y-4">
                <Card>
                    <CardContent className="p-4">
                        {isLoading ? (
                            <SettingsTabLoadingState className="p-8" label={t('storageLocations.loading')} />
                        ) : tree?.length === 0 ? (
                            <Empty>
                                <EmptyDescription>{t('storageLocations.empty')}</EmptyDescription>
                            </Empty>
                        ) : (
                            <div className="space-y-1">
                                {tree?.map(loc => (
                                    <LocationTreeItem key={loc.id} location={loc} onDelete={handleDelete} />
                                ))}
                            </div>
                        )}
                    </CardContent>
                </Card>
            </div>

            <div>
                <Card>
                    <CardHeader>
                        <CardTitle>{t('storageLocations.add.title')}</CardTitle>
                        <CardDescription>{t('storageLocations.add.description')}</CardDescription>
                    </CardHeader>
                    <CardContent>
                        <form onSubmit={handleCreate} className="space-y-4">
                            <div className="space-y-2">
                                <label htmlFor="location-name" className="text-sm font-medium">{t('storageLocations.form.name')}</label>
                                <Input
                                    id="location-name"
                                    value={newItem.name}
                                    onChange={e => setNewItem({ ...newItem, name: e.target.value })}
                                    placeholder={t('storageLocations.form.namePlaceholder')}
                                    required
                                />
                            </div>

                            <div className="space-y-2">
                                <label htmlFor="location-code" className="text-sm font-medium">{t('storageLocations.form.code')}</label>
                                <Input
                                    id="location-code"
                                    value={newItem.code}
                                    onChange={e => setNewItem({ ...newItem, code: e.target.value })}
                                    placeholder={t('storageLocations.form.codePlaceholder')}
                                    required
                                />
                            </div>

                            <div className="space-y-2">
                                <label htmlFor="location-type" className="text-sm font-medium">{t('storageLocations.form.type')}</label>
                                <Select
                                    value={newItem.type}
                                    onValueChange={(val: LocationType) => setNewItem({ ...newItem, type: val })}
                                >
                                    <SelectTrigger id="location-type">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="warehouse">{t('storageLocations.types.warehouse')}</SelectItem>
                                        <SelectItem value="aisle">{t('storageLocations.types.aisle')}</SelectItem>
                                        <SelectItem value="shelf">{t('storageLocations.types.shelf')}</SelectItem>
                                        <SelectItem value="bin">{t('storageLocations.types.bin')}</SelectItem>
                                        <SelectItem value="customer_storage">{t('storageLocations.types.customer_storage')}</SelectItem>
                                        <SelectItem value="staging_tote">{t('storageLocations.types.staging_tote')}</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>

                            <div className="space-y-2">
                                <label htmlFor="location-parent" className="text-sm font-medium">{t('storageLocations.form.parent')}</label>
                                <Select
                                    value={newItem.parentId}
                                    onValueChange={(val) => setNewItem({ ...newItem, parentId: val === 'none' ? '' : val })}
                                    disabled={newItem.type === 'warehouse'}
                                >
                                    <SelectTrigger id="location-parent">
                                        <SelectValue placeholder={newItem.type === 'warehouse' ? t('storageLocations.form.parentNone') : t('storageLocations.form.parentSelect')} />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="none">{t('storageLocations.form.parentNone')}</SelectItem>
                                        {flatLocations.map(loc => (
                                            <SelectItem key={loc.id} value={loc.id}>
                                                {loc.name} ({t(`storageLocations.types.${loc.type}`)})
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>

                            {toteNeedsParent && (
                                <p className="text-sm text-muted-foreground">{t('storageLocations.form.toteParentRequired')}</p>
                            )}

                            {isTote && (
                                <div className="space-y-2">
                                    <label className="flex items-center gap-2 text-sm font-medium min-h-11">
                                        <input
                                            type="checkbox"
                                            className="h-4 w-4"
                                            checked={seriesEnabled}
                                            onChange={e => setSeriesEnabled(e.target.checked)}
                                        />
                                        {t('storageLocations.series.toggle')}
                                    </label>
                                    {seriesEnabled && (
                                        <div className="grid grid-cols-2 gap-2">
                                            <div className="space-y-1">
                                                <label htmlFor="location-series-from" className="text-sm font-medium">{t('storageLocations.series.from')}</label>
                                                <Input
                                                    id="location-series-from"
                                                    type="number"
                                                    min={0}
                                                    className="min-h-11"
                                                    value={seriesRange.from}
                                                    onChange={e => setSeriesRange({ ...seriesRange, from: e.target.value })}
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <label htmlFor="location-series-to" className="text-sm font-medium">{t('storageLocations.series.to')}</label>
                                                <Input
                                                    id="location-series-to"
                                                    type="number"
                                                    min={0}
                                                    className="min-h-11"
                                                    value={seriesRange.to}
                                                    onChange={e => setSeriesRange({ ...seriesRange, to: e.target.value })}
                                                />
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            <Button type="submit" className="w-full max-md:min-h-11" disabled={createMutation.isPending || toteNeedsParent}>
                                {createMutation.isPending && <Loader2 className="animate-spin mr-2 h-4 w-4" />}
                                {isTote && seriesEnabled ? t('storageLocations.series.submit') : t('storageLocations.form.submit')}
                            </Button>
                        </form>
                    </CardContent>
                </Card>
            </div>
        </div>
    )
}

// ─── Revenue Groups Section ────────────────────────────────────────────────
function RevenueGroupsSection() {
    const { data: groups, isLoading } = useRevenueGroups()

    return (
        <div className="p-4 sm:p-6 bg-card border rounded-lg shadow-sm">
            <div className="flex justify-end mb-6 max-sm:flex-wrap max-sm:gap-3">
                <AddRevenueGroupDialog />
            </div>
            {isLoading ? (
                <SettingsTabLoadingState className="py-12" />
            ) : (
                <RevenueGroupTable groups={groups || []} />
            )}
        </div>
    )
}

// ─── Brands Section ────────────────────────────────────────────────────────
function BrandsSection() {
    const { data: brands, isLoading } = useBrands()
    const [editingBrand, setEditingBrand] = React.useState<Brand | null>(null)

    return (
        <div className="p-4 sm:p-6 bg-card border rounded-lg shadow-sm">
            <div className="flex justify-end mb-6 max-sm:flex-wrap max-sm:gap-3">
                <AddBrandDialog brand={editingBrand} onClose={() => setEditingBrand(null)} />
            </div>
            {isLoading ? (
                <SettingsTabLoadingState className="py-12" />
            ) : (
                <BrandTable brands={brands || []} onEdit={setEditingBrand} />
            )}
        </div>
    )
}

// ─── Finance Section ───────────────────────────────────────────────────────
function FinanceSection({ canManageTeam, openExportProfile }: { canManageTeam: boolean; openExportProfile: boolean }) {
    const finance = useFinanceSettingsForm()

    return (
        <>
            <FinanceSettingsTab
                form={finance}
                canManageExports={canManageTeam}
                canEdit={canManageTeam}
                openExportProfile={openExportProfile}
            />
            <LockDateAlertDialog form={finance} />
        </>
    )
}

type SectionRendererProps = {
    canManageTeam: boolean
    openExportProfile: boolean
}

const SECTION_RENDERERS: Record<SettingsTab, (props: SectionRendererProps) => React.ReactNode> = {
    "finance": ({ canManageTeam, openExportProfile }) => (
        <FinanceSection canManageTeam={canManageTeam} openExportProfile={openExportProfile} />
    ),
    "voice-translation": () => <VoiceTranslationSettingsTab />,
    "revenue-groups": () => <RevenueGroupsSection />,
    "brands": () => <BrandsSection />,
    "legal-entities": () => <LegalEntitiesSettingsTab />,
    "sites": () => <SitesSettingsTab />,
    "locations": () => <StorageLocationsTab />,
    "employees": () => <EmployeeSettingsTab />,
    "bays": () => <BaySettingsTab />,
    "hours": () => <WorkshopHoursSettingsPanel />,
    "labor": () => (
      <div className="space-y-8">
        <LaborCategoriesTab />
        <LaborPriceGroupsSection />
        <LaborPackagesSection />
      </div>
    ),
    "vehicle-data": () => <VehicleDataSettingsPanel />,
    "margin-rules": () => <MarginRulesTab />,
    "data-import": () => <DataImportSettingsTab />,
    "custom-fields": () => <CustomFieldsSettingsTab />,
    "online-booking": () => <OnlineBookingSettingsTab />,
    "tyre-storage": () => <TyreStorageSettingsTab />,
    "team": () => <TeamSettingsTab />,
    "api-keys": () => <ApiKeysSettingsTab />,
    "webhooks": () => <WebhooksSettingsTab />,
    "scanner": () => <ScannerSettingsTab />,
    "audit-logs": () => (
        <div className="p-4 sm:p-6 bg-card border rounded-lg shadow-sm">
            <AuditLogsTab />
        </div>
    ),
    "notifications": () => <NotificationsSettingsTab />,
}

function SettingsSectionPanel({
    section,
    canManageTeam,
    openExportProfile,
}: {
    section: SettingsTab
    canManageTeam: boolean
    openExportProfile: boolean
}) {
    return SECTION_RENDERERS[section]({ canManageTeam, openExportProfile })
}

// ─── Main Settings Page ────────────────────────────────────────────────────
export default function SettingsPage() {
    const { t } = useTranslation(['settings', 'common'])
    React.useEffect(() => {
        void ensureNamespaceLoaded('settings')
    }, [])
    const sessionQuery = useAuthSession()
    const access = useAccess()
    const { section } = useParams<{ section?: string }>()
    const location = useLocation()
    const [searchParams] = useSearchParams()

    if (sessionQuery.isLoading || !access.ready) {
        return <PageLoader />
    }

    const legacyRedirect = resolveLegacySettingsRedirect(location.search, location.hash)
    if (legacyRedirect) {
        return <Navigate to={legacyRedirect} replace />
    }

    const canManageTeam = can(access, 'member.update')
    const visibleTabs = getVisibleTabsForSession(sessionQuery.data, access, canManageTeam)

    if (!section) {
        return <SettingsOverview visibleTabs={visibleTabs} />
    }

    const activeSection = visibleTabs.find((tab) => tab === section)
    if (!activeSection) {
        return <Navigate to={APP_ROUTE_PATHS.settings} replace />
    }

    const sectionTitle = t(SETTINGS_SECTION_META[activeSection].labelKey)

    return (
        <div className="space-y-6">
            <PageHeader
                className="mb-0"
                breadcrumbs={
                    <Breadcrumbs
                        items={[
                            { label: t('page.title'), to: APP_ROUTE_PATHS.settings },
                            { label: sectionTitle },
                        ]}
                    />
                }
                leading={
                    <Button variant="ghost" size="icon" className="max-sm:min-h-11 max-sm:min-w-11" asChild>
                        <Link to={APP_ROUTE_PATHS.settings} aria-label={t('page.backToOverview')}>
                            <ArrowLeft className="h-4 w-4" />
                        </Link>
                    </Button>
                }
                title={sectionTitle}
            />

            <SettingsSectionPanel
                section={activeSection}
                canManageTeam={canManageTeam}
                openExportProfile={canManageTeam && searchParams.get("subtab") === "accounting-export"}
            />
        </div>
    )
}

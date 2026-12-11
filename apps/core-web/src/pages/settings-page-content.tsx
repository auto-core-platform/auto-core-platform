import * as React from "react"
import { useTranslation } from "react-i18next"
import { Link, Navigate, useLocation, useParams, useSearchParams } from "react-router-dom"
import { ArrowLeft, Box, ChevronDown, ChevronRight, Folder, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { can } from "@/access/access"
import { useAccess } from "@/access/use-access"
import { useAuthSession } from "@/api/auth-session"
import { useRevenueGroups } from "@/api/useFinance"
import { useBrands } from "@/api/brands"
import { LocationCreateCard } from "./location-create-card"
import { useLocationTree, useDeleteLocation, type StorageLocation } from "@/api/locations"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { useRevenueGroupAssignments } from "@/components/settings/use-revenue-group-assignments"
import { InfoHint } from "@/components/ui/info-hint"
import { RevenueGroupTable } from "@/components/RevenueGroupTable"
import { AddRevenueGroupDialog } from "@/components/AddRevenueGroupDialog"
import { BrandTable } from "@/components/BrandTable"
import { AddBrandDialog } from "@/components/AddBrandDialog"
import { LaborCategoriesReadOnly } from "@/components/labor/LaborCategoriesReadOnly"
import { LaborCategoriesTab } from "@/components/labor/LaborCategoriesTab"
import { LaborOperationsSection } from "@/components/labor/LaborOperationsSection"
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
    isTabReadOnly,
    isRestrictedSection,
    resolveLegacySettingsRedirect,
    SETTINGS_SECTION_META,
    type SettingsTab,
} from "./settings-page-tabs"
import { SettingsOverview } from "@/components/settings/SettingsOverview"
import { SettingsTabLoadingState } from "@/components/settings/settings-tab-shared"
import { PageHeader } from "@/components/layout/PageHeader"
import { Breadcrumbs } from "@/components/navigation/Breadcrumbs"
import { Empty, EmptyDescription } from "@/components/ui/empty"

// Delete needs stock.location.manage; readers get no button.
function LocationDeleteAction({ location, onDelete, canDelete }: { location: StorageLocation; onDelete: (id: string) => void; canDelete: boolean }) {
    const { t } = useTranslation(['settings'])
    if (!canDelete) return null
    return (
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
    )
}

// ─── Location Tree Item (reused from former LocationManagement) ────────────
const LocationTreeItem = ({
    location,
    level = 0,
    onDelete,
    canDelete,
}: {
    location: StorageLocation;
    level?: number;
    onDelete: (id: string) => void;
    canDelete: boolean;
}) => {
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

                <LocationDeleteAction location={location} onDelete={onDelete} canDelete={canDelete} />
            </div>

            {expanded && hasChildren && (
                <div className="ml-2">
                    {location.children!.map(child => (
                        <LocationTreeItem key={child.id} location={child} level={level + 1} onDelete={onDelete} canDelete={canDelete} />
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
    const deleteMutation = useDeleteLocation()
    const canManage = can(useAccess(), 'stock.location.manage')

    const handleDelete = async (id: string) => {
        try {
            await deleteMutation.mutateAsync(id)
            toast.success(t('storageLocations.toast.deleted'))
            refetch()
        } catch (error: unknown) {
            toast.error(getErrorMessage(error, t('storageLocations.toast.deleteFailed')))
        }
    }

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
                                    <LocationTreeItem key={loc.id} location={loc} onDelete={handleDelete} canDelete={canManage} />
                                ))}
                            </div>
                        )}
                    </CardContent>
                </Card>
            </div>

            {canManage ? <LocationCreateCard tree={tree} refetch={refetch} /> : null}
        </div>
    )
}

// ─── Revenue Groups Section ────────────────────────────────────────────────
function RevenueGroupsSection({ canSeeProfiles }: { canSeeProfiles: boolean }) {
    const { t } = useTranslation('settings')
    const { data: groups, isLoading } = useRevenueGroups()
    const access = useAccess()
    const { assignments, assignPath } = useRevenueGroupAssignments(groups, canSeeProfiles)

    return (
        <div className="p-4 sm:p-6 bg-card border rounded-lg shadow-sm">
            <div className="mb-6 flex items-start justify-between gap-3 max-sm:flex-wrap">
                <div className="flex items-center gap-1">
                    <p className="max-w-prose text-sm text-muted-foreground">{t('revenueGroups.intro')}</p>
                    <InfoHint label={t('revenueGroups.introHintLabel')}>{t('revenueGroups.introHint')}</InfoHint>
                </div>
                {can(access, 'finance.revenue_group.create') ? <AddRevenueGroupDialog assignPath={assignPath} /> : null}
            </div>
            {isLoading ? (
                <SettingsTabLoadingState className="py-12" />
            ) : (
                <RevenueGroupTable groups={groups || []} assignments={assignments} />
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
    entityId: string | null
}

const SECTION_RENDERERS: Record<SettingsTab, (props: SectionRendererProps) => React.ReactNode> = {
    "finance": ({ canManageTeam, openExportProfile }) => (
        <FinanceSection canManageTeam={canManageTeam} openExportProfile={openExportProfile} />
    ),
    "voice-translation": () => <VoiceTranslationSettingsTab />,
    "revenue-groups": ({ canManageTeam }) => <RevenueGroupsSection canSeeProfiles={canManageTeam} />,
    "brands": () => <BrandsSection />,
    "legal-entities": ({ entityId }) => <LegalEntitiesSettingsTab initialEntityId={entityId} />,
    "sites": () => <SitesSettingsTab />,
    "locations": () => <StorageLocationsTab />,
    "employees": () => <EmployeeSettingsTab />,
    "bays": () => <BaySettingsTab />,
    "hours": () => <WorkshopHoursSettingsPanel />,
    "labor": () => (
      <div className="space-y-8">
        <LaborCategoriesSection />
        <LaborOperationsSection />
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
    entityId,
}: {
    section: SettingsTab
    canManageTeam: boolean
    openExportProfile: boolean
    entityId: string | null
}) {
    return SECTION_RENDERERS[section]({ canManageTeam, openExportProfile, entityId })
}

/** Redirects to the settings overview and says why (no silent jump, AUT-1844). */
function RestrictedSectionRedirect({ notify }: { notify: boolean }) {
    const { t } = useTranslation(['settings'])
    React.useEffect(() => {
        if (notify) toast.info(t('page.sectionRestricted'), { id: 'settings-section-restricted' })
    }, [notify, t])
    return <Navigate to={APP_ROUTE_PATHS.settings} replace />
}

function SettingsReadOnlyHint({ section }: { section: SettingsTab }) {
    const { t } = useTranslation(['settings'])
    const access = useAccess()
    if (!isTabReadOnly(access, section)) return null
    return <p className="text-sm text-muted-foreground" data-testid="settings-read-only-hint">{t('page.readOnly')}</p>
}

function LaborCategoriesSection() {
    const canManage = can(useAccess(), 'labor.category.manage')
    return canManage ? <LaborCategoriesTab /> : <LaborCategoriesReadOnly />
}

// ─── Main Settings Page ────────────────────────────────────────────────────
export default function SettingsPage() {
    const { t } = useTranslation(['settings', 'common'])
    React.useEffect(() => {
        void ensureNamespaceLoaded('settings')
    }, [])
    const sessionQuery = useAuthSession()
    const access = useAccess()
    const { section: sectionParam, entityId } = useParams<{ section?: string; entityId?: string }>()
    const section = sectionParam ?? (entityId ? 'legal-entities' : undefined)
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
        return <RestrictedSectionRedirect notify={isRestrictedSection(section, access, canManageTeam)} />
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

            <SettingsReadOnlyHint section={activeSection} />

            <SettingsSectionPanel
                section={activeSection}
                canManageTeam={canManageTeam}
                openExportProfile={canManageTeam && searchParams.get("subtab") === "accounting-export"}
                entityId={searchParams.get("entity")}
            />
        </div>
    )
}

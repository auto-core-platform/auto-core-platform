import * as React from "react"
import { SettingsForbiddenGuard } from "@/components/settings/SettingsForbiddenGuard"
import { useTranslation } from "react-i18next"
import { Link, Navigate, useLocation, useParams, useSearchParams } from "react-router-dom"
import { ArrowLeft, Pencil, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { can, canAny } from "@/access/access"
import { useAccess } from "@/access/use-access"
import { useAuthSession } from "@/api/auth-session"
import { useRevenueGroups } from "@/api/useFinance"
import { useBrands } from "@/api/brands"
import { safeReturnPath } from "@/lib/safe-return-path"
import { LocationCreateCard } from "./location-create-card"
import { LocationEditDialog } from "./location-edit-dialog"
import { LocationTreeItem } from "./location-tree-item"
import { useLocationTree, useDeleteLocation, type StorageLocation } from "@/api/locations"
import { Button } from "@/components/ui/button"
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Card, CardContent } from "@/components/ui/card"
import { useRevenueGroupAssignments } from "@/components/settings/use-revenue-group-assignments"
import { InfoHint } from "@/components/ui/info-hint"
import { RevenueGroupTable } from "@/components/RevenueGroupTable"
import { AddRevenueGroupDialog } from "@/components/AddRevenueGroupDialog"
import { BrandTable } from "@/components/BrandTable"
import { AddBrandDialog } from "@/components/AddBrandDialog"
import { BrandListFilters } from "@/components/BrandListFilters"
import { filterBrands, type BrandTypeFilter } from "@/components/brand-list-filter"
import { LaborCategoriesReadOnly } from "@/components/labor/LaborCategoriesReadOnly"
import { LaborCategoriesTab } from "@/components/labor/LaborCategoriesTab"
import { LaborOperationsSection } from "@/components/labor/LaborOperationsSection"
import { LaborPriceGroupsSection } from "@/components/labor/LaborPriceGroupsSection"
import { PartsPricingSection } from "@/components/settings/parts-pricing/PartsPricingSection"
import { LaborPackagesSection } from "@/components/labor/LaborPackagesSection"
import { PageLoader } from "@/components/ui/PageLoader"
import { EmployeeSettingsTab } from "@/components/settings/EmployeeSettingsTab"
import { BaySettingsTab } from "@/components/settings/BaySettingsTab"
import { WorkshopHoursSettingsPanel } from "@/components/settings/workshop-hours-settings-panel"
import { WorkshopKpiTargetsCard } from "@/components/settings/WorkshopKpiTargetsCard"
import { WorkshopKpiPersonReportCard } from "@/components/settings/WorkshopKpiPersonReportCard"
import { TeamSettingsTab } from "@/components/settings/TeamSettingsTab"
import { ApiKeysSettingsTab } from "@/components/settings/ApiKeysSettingsTab"
import { WebhooksSection } from "@/components/settings/WebhooksSection"
import { ScannerSettingsTab } from "@/components/settings/scanner/ScannerSettingsTab"
import { AutosignSettingsTab } from "@/components/settings/autosign/AutosignSettingsTab"
import { VoiceTranslationSettingsTab } from "@/components/settings/VoiceTranslationSettingsTab"
import { AgentRulesSettingsTab } from "@/components/settings/AgentRulesSettingsTab"
import { AuditLogsTab } from "@/components/settings/AuditLogsTab"
import { NotificationsSettingsTab } from "@/components/settings/notifications/NotificationsSettingsTab"
import { LegalEntitiesSettingsTab } from "@/components/settings/LegalEntitiesSettingsTab"
import { PurchaseContractTextNotice } from "@/components/settings/PurchaseContractTextNotice"
import { SitesSettingsTab } from "@/components/settings/sites-settings-tab"
import { CashRegistersSettingsTab } from "@/components/settings/CashRegistersSettingsTab"
import { VehicleDataSettingsPanel } from "@/components/settings/vehicle-data-settings-panel"
import { MarginRulesTab } from "@/components/settings/MarginRulesTab"
import { DataImportSettingsTab } from "@/components/settings/data-import/DataImportSettingsTab"
import { CustomFieldsSettingsTab } from "@/components/settings/CustomFieldsSettingsTab"
import { TyreStorageSettingsTab } from "@/components/settings/TyreStorageSettingsTab"
import { OnlineBookingSettingsTab } from "@/components/settings/OnlineBookingSettingsTab"
import { getErrorMessage } from "@/lib/error-utils"
import { ensureNamespaceLoaded } from "@/lib/i18n"
import { APP_ROUTE_PATHS } from "@/lib/app-route-paths"
import type { Brand } from "@/api/types"
import { FinanceSettingsTab, LockDateAlertDialog, useFinanceSettingsForm } from "./settings-finance-tab"
import {
    getVisibleTabsForSession,
    isTabReadOnly,
    isRestrictedSection,
    isAdminOnlyRestriction,
    resolveLegacySettingsRedirect,
    SETTINGS_SECTION_META,
    type SettingsTab,
} from "./settings-page-tabs"
import { SettingsScopeNote } from "@/components/settings/settings-scope-note"
import { SettingsOverview } from "@/components/settings/SettingsOverview"
import { SettingsTabLoadingState } from "@/components/settings/settings-tab-shared"
import { PageHeader } from "@/components/layout/PageHeader"
import { Breadcrumbs } from "@/components/navigation/Breadcrumbs"
import { ACCOUNTING_EXPORT_PERMISSIONS } from "@/components/navigation/nav-config"
import { Empty, EmptyDescription } from "@/components/ui/empty"
import { LocationRowActions } from "@/components/settings/location-row-actions"
import { useBinLabelPalette } from "@/components/settings/use-bin-label-palette"
import { PrintLabelDialog } from "@/features/labels/PrintLabelDialog"

// Editing and deleting need stock.location.manage; readers only get the label button of a bin.
function LocationManageActions({ location, onDelete, onEdit }: { location: StorageLocation; onDelete: (id: string) => void; onEdit: (location: StorageLocation) => void }) {
    const { t } = useTranslation(['settings'])
    const [confirmOpen, setConfirmOpen] = React.useState(false)
    return (
        <>
            <Button
                variant="ghost"
                size="icon"
                className="min-h-11 min-w-11"
                aria-label={t('storageLocations.editAria', { name: location.name, code: location.code })}
                onClick={(e) => {
                    e.stopPropagation()
                    onEdit(location)
                }}
            >
                <Pencil className="h-4 w-4" />
            </Button>
            <Button
                variant="ghost"
                size="icon"
                className="min-h-11 min-w-11 text-destructive hover:text-destructive/80"
                aria-label={t('storageLocations.deleteAria', { name: location.name, code: location.code })}
                onClick={(e) => {
                    e.stopPropagation()
                    setConfirmOpen(true)
                }}
            >
                <Trash2 className="h-4 w-4" />
            </Button>
            <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{t('storageLocations.deleteTitle')}</AlertDialogTitle>
                        <AlertDialogDescription>{t('storageLocations.deleteConfirm', { name: location.name })}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{t('storageLocations.cancel')}</AlertDialogCancel>
                        <AlertDialogAction onClick={() => onDelete(location.id)}>{t('storageLocations.deleteAction')}</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </>
    )
}

// ─── Storage Locations Tab Content ─────────────────────────────────────────
function StorageLocationsTab() {
    const { t } = useTranslation(['settings', 'common'])
    const { data: tree, isLoading, refetch } = useLocationTree({ includeInactive: true })
    const { data: activeTree } = useLocationTree()
    const [editing, setEditing] = React.useState<StorageLocation | null>(null)
    const deleteMutation = useDeleteLocation()
    const canManage = can(useAccess(), 'stock.location.manage')
    const [labelBin, setLabelBin] = React.useState<StorageLocation | null>(null)
    useBinLabelPalette(tree, setLabelBin)
    const [searchParams] = useSearchParams()
    const initialType = searchParams.get('type') === 'staging_tote' ? 'staging_tote' : undefined
    const returnTo = safeReturnPath(searchParams.get('returnTo'))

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
                                    <LocationTreeItem
                                        key={loc.id}
                                        location={loc}
                                        renderActions={row => (
                                            <LocationRowActions location={row} onPrintLabel={setLabelBin}>
                                                {canManage ? <LocationManageActions location={row} onDelete={handleDelete} onEdit={setEditing} /> : null}
                                            </LocationRowActions>
                                        )}
                                    />
                                ))}
                            </div>
                        )}
                    </CardContent>
                </Card>
            </div>

            {canManage ? <LocationCreateCard tree={activeTree} refetch={refetch} initialType={initialType} returnTo={returnTo} /> : null}
            {canManage ? <LocationEditDialog location={editing} tree={tree ?? []} onClose={() => setEditing(null)} /> : null}
            {labelBin ? <PrintLabelDialog label={{ code: labelBin.code, name: labelBin.name }} onClose={() => setLabelBin(null)} /> : null}
        </div>
    )
}

// ─── Revenue Groups Section ────────────────────────────────────────────────
function RevenueGroupsSection() {
    const { t } = useTranslation('settings')
    const { data: groups, isLoading } = useRevenueGroups()
    const access = useAccess()
    const { assignments, assignPath, canEditMapping } = useRevenueGroupAssignments(groups)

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
                <RevenueGroupTable groups={groups || []} assignments={assignments} canEditMapping={canEditMapping} />
            )}
        </div>
    )
}

// ─── Brands Section ────────────────────────────────────────────────────────
function BrandsSection() {
    const { data: brands, isLoading } = useBrands({ includeInactive: true })
    const [editingBrand, setEditingBrand] = React.useState<Brand | null>(null)
    const [search, setSearch] = React.useState("")
    const [type, setType] = React.useState<BrandTypeFilter>("all")
    const visibleBrands = React.useMemo(() => filterBrands(brands ?? [], search, type), [brands, search, type])

    return (
        <div className="p-4 sm:p-6 bg-card border rounded-lg shadow-sm">
            <div className="flex justify-between mb-6 gap-3 max-sm:flex-col">
                <BrandListFilters search={search} onSearchChange={setSearch} type={type} onTypeChange={setType} />
                <AddBrandDialog brand={editingBrand} onClose={() => setEditingBrand(null)} />
            </div>
            {isLoading ? (
                <SettingsTabLoadingState className="py-12" />
            ) : (
                <BrandTable brands={visibleBrands} allBrands={brands ?? []} onEdit={setEditingBrand} />
            )}
        </div>
    )
}

const canUseAccountingExport = (access: Parameters<typeof can>[0]) => canAny(access, ACCOUNTING_EXPORT_PERMISSIONS)

// ─── Finance Section ───────────────────────────────────────────────────────
function FinanceSection({
    canManageTeam,
    canManageExports,
    canSeeExportProfile,
    openExportProfile,
}: {
    canManageTeam: boolean
    canManageExports: boolean
    canSeeExportProfile: boolean
    openExportProfile: boolean
}) {
    const [searchParams] = useSearchParams()
    // The accounting export links here with the entity whose lock date it checks (AUT-2881).
    const finance = useFinanceSettingsForm(searchParams.get('legalEntityId') ?? undefined)

    return (
        <>
            <FinanceSettingsTab
                form={finance}
                canManageExports={canManageExports}
                canSeeExportProfile={canSeeExportProfile}
                canEdit={canManageTeam}
                openExportProfile={openExportProfile}
                requestedAction={searchParams.get('action')}
            />
            <LockDateAlertDialog form={finance} />
        </>
    )
}

type SectionRendererProps = {
    canManageTeam: boolean
    canManageExports: boolean
    canSeeExportProfile: boolean
    openExportProfile: boolean
    entityId: string | null
}

const SECTION_RENDERERS: Record<SettingsTab, (props: SectionRendererProps) => React.ReactNode> = {
    "finance": ({ canManageTeam, canManageExports, canSeeExportProfile, openExportProfile }) => (
        <FinanceSection
            canManageTeam={canManageTeam}
            canManageExports={canManageExports}
            canSeeExportProfile={canSeeExportProfile}
            openExportProfile={openExportProfile}
        />
    ),
    "voice-translation": () => <VoiceTranslationSettingsTab />,
    "revenue-groups": () => <RevenueGroupsSection />,
    "brands": () => <SettingsForbiddenGuard section="brands"><BrandsSection /></SettingsForbiddenGuard>,
    "legal-entities": ({ entityId }) => (
        <div className="space-y-4">
            <PurchaseContractTextNotice />
            <LegalEntitiesSettingsTab initialEntityId={entityId} />
        </div>
    ),
    "sites": () => <SitesSettingsTab />,
    "cash-registers": () => <CashRegistersSettingsTab />,
    "locations": () => <SettingsForbiddenGuard section="locations"><StorageLocationsTab /></SettingsForbiddenGuard>,
    "employees": () => <EmployeeSettingsTab />,
    "bays": () => <SettingsForbiddenGuard section="bays"><BaySettingsTab /></SettingsForbiddenGuard>,
    "hours": () => <WorkshopHoursSettingsPanel />,
    "labor": () => (
      <SettingsForbiddenGuard section="labor">
        <div className="space-y-8">
          <LaborCategoriesSection />
          <LaborOperationsSection />
          <LaborPriceGroupsSection />
          <LaborPackagesSection />
          <WorkshopKpiTargetsCard />
          <WorkshopKpiPersonReportCard />
        </div>
      </SettingsForbiddenGuard>
    ),
    "vehicle-data": () => <VehicleDataSettingsPanel />,
    "margin-rules": () => (
      <div className="space-y-8">
        <MarginRulesTab />
        <PartsPricingSection />
      </div>
    ),
    "data-import": () => <DataImportSettingsTab />,
    "custom-fields": () => <CustomFieldsSettingsTab />,
    "online-booking": () => <OnlineBookingSettingsTab />,
    "tyre-storage": () => <TyreStorageSettingsTab />,
    "team": () => <TeamSettingsTab />,
    "api-keys": () => <ApiKeysSettingsTab />,
    "webhooks": () => <WebhooksSection />,
    "scanner": () => <ScannerSettingsTab />,
    "autosign": () => <AutosignSettingsTab />,
    "audit-logs": () => (
        <div className="p-4 sm:p-6 bg-card border rounded-lg shadow-sm">
            <AuditLogsTab />
        </div>
    ),
    "notifications": () => <NotificationsSettingsTab />,
    "assistant": () => <AgentRulesSettingsTab />,
}

function SettingsSectionPanel({
    section,
    canManageTeam,
    canManageExports,
    canSeeExportProfile,
    openExportProfile,
    entityId,
}: {
    section: SettingsTab
    canManageTeam: boolean
    canManageExports: boolean
    canSeeExportProfile: boolean
    openExportProfile: boolean
    entityId: string | null
}) {
    return SECTION_RENDERERS[section]({ canManageTeam, canManageExports, canSeeExportProfile, openExportProfile, entityId })
}

/** Redirects to the settings overview and says why (no silent jump, AUT-1844). */
function RestrictedSectionRedirect({ notify, adminOnly }: { notify: boolean; adminOnly: boolean }) {
    const { t } = useTranslation(['settings'])
    React.useEffect(() => {
        if (notify) toast.info(t(adminOnly ? 'page.sectionRestrictedAdmin' : 'page.sectionRestricted'), { id: 'settings-section-restricted' })
    }, [notify, adminOnly, t])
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
    const canManageExports = canUseAccountingExport(access)
    // The export page shows the profile as a form: only for roles that may also save it.
    const canSeeExportProfile = can(access, 'legal_entity.accounting_profile.update')
    const visibleTabs = getVisibleTabsForSession(sessionQuery.data, access, canManageTeam)

    if (!section) {
        return <SettingsOverview visibleTabs={visibleTabs} />
    }

    const activeSection = visibleTabs.find((tab) => tab === section)
    if (!activeSection) {
        return <RestrictedSectionRedirect notify={isRestrictedSection(section, access, canManageTeam)} adminOnly={isAdminOnlyRestriction(section, canManageTeam)} />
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

            <SettingsScopeNote section={activeSection} />
            <SettingsReadOnlyHint section={activeSection} />

            <SettingsSectionPanel
                section={activeSection}
                canManageTeam={canManageTeam}
                canManageExports={canManageExports}
                canSeeExportProfile={canSeeExportProfile}
                openExportProfile={canManageExports && searchParams.get("subtab") === "accounting-export"}
                entityId={searchParams.get("entity")}
            />
        </div>
    )
}

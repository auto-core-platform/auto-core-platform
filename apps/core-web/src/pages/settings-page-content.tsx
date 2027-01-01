import * as React from "react"
import { useTranslation } from "react-i18next"
import { Link, Navigate, useLocation, useParams } from "react-router-dom"
import { ArrowLeft } from "lucide-react"
import { toast } from "sonner"

import { can } from "@/access/access"
import { useAccess } from "@/access/use-access"
import { useAuthSession } from "@/api/auth-session"
import { Button } from "@/components/ui/button"
import { PageLoader } from "@/components/ui/PageLoader"
import { ensureNamespaceLoaded } from "@/lib/i18n"
import { APP_ROUTE_PATHS } from "@/lib/app-route-paths"
import {
    getVisibleTabsForSession,
    isTabReadOnly,
    isRestrictedSection,
    isAdminOnlyRestriction,
    resolveLegacySettingsRedirect,
    SETTINGS_SECTION_META,
    type SettingsTab,
} from "./settings-page-tabs"
import { SettingsSectionPanel } from "./settings-section-panel"
import { SettingsScopeNote } from "@/components/settings/settings-scope-note"
import { SettingsOverview } from "@/components/settings/SettingsOverview"
import { PageHeader } from "@/components/layout/PageHeader"
import { Breadcrumbs } from "@/components/navigation/Breadcrumbs"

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

            <SettingsSectionPanel section={activeSection} />
        </div>
    )
}

import * as React from "react"

import { SettingsForbiddenGuard } from "@/components/settings/SettingsForbiddenGuard"
import { SettingsTabLoadingState } from "@/components/settings/settings-tab-shared"
import { lazyWithRetry } from "@/lib/lazyWithRetry"
import type { SettingsTab } from "./settings-page-tabs"

/** One section is shown at a time, so the code of each loads when it opens (AUT-4944). */
const SECTIONS: Record<SettingsTab, React.LazyExoticComponent<React.ComponentType>> = {
    "finance": lazyWithRetry(() => import("@/components/settings/FinanceSection").then((m) => ({ default: m.FinanceSection }))),
    "cash-registers": lazyWithRetry(() => import("@/components/settings/CashRegistersSettingsTab").then((m) => ({ default: m.CashRegistersSettingsTab }))),
    "voice-translation": lazyWithRetry(() => import("@/components/settings/small-settings-sections").then((m) => ({ default: m.VoiceTranslationSettingsTab }))),
    "revenue-groups": lazyWithRetry(() => import("@/components/settings/RevenueGroupsSection").then((m) => ({ default: m.RevenueGroupsSection }))),
    "brands": lazyWithRetry(() => import("@/components/settings/BrandsSection").then((m) => ({ default: m.BrandsSection }))),
    "legal-entities": lazyWithRetry(() => import("@/components/settings/LegalEntitiesSection").then((m) => ({ default: m.LegalEntitiesSection }))),
    "sites": lazyWithRetry(() => import("@/components/settings/sites-settings-tab").then((m) => ({ default: m.SitesSettingsTab }))),
    "locations": lazyWithRetry(() => import("@/components/settings/StorageLocationsSection").then((m) => ({ default: m.StorageLocationsSection }))),
    "employees": lazyWithRetry(() => import("@/components/settings/small-settings-sections").then((m) => ({ default: m.EmployeeSettingsTab }))),
    "bays": lazyWithRetry(() => import("@/components/settings/BaySettingsTab").then((m) => ({ default: m.BaySettingsTab }))),
    "hours": lazyWithRetry(() => import("@/components/settings/workshop-hours-settings-panel").then((m) => ({ default: m.WorkshopHoursSettingsPanel }))),
    "labor": lazyWithRetry(() => import("@/components/settings/LaborSection").then((m) => ({ default: m.LaborSection }))),
    "vehicle-data": lazyWithRetry(() => import("@/components/settings/vehicle-data-settings-panel").then((m) => ({ default: m.VehicleDataSettingsPanel }))),
    "margin-rules": lazyWithRetry(() => import("@/components/settings/MarginRulesSection").then((m) => ({ default: m.MarginRulesSection }))),
    "data-import": lazyWithRetry(() => import("@/components/settings/data-import/DataImportSettingsTab").then((m) => ({ default: m.DataImportSettingsTab }))),
    "custom-fields": lazyWithRetry(() => import("@/components/settings/CustomFieldsSettingsTab").then((m) => ({ default: m.CustomFieldsSettingsTab }))),
    "online-booking": lazyWithRetry(() => import("@/components/settings/OnlineBookingSettingsTab").then((m) => ({ default: m.OnlineBookingSettingsTab }))),
    "tyre-storage": lazyWithRetry(() => import("@/components/settings/small-settings-sections").then((m) => ({ default: m.TyreStorageSettingsTab }))),
    "team": lazyWithRetry(() => import("@/components/settings/TeamSettingsPanel").then((m) => ({ default: m.TeamSettingsPanel }))),
    "api-keys": lazyWithRetry(() => import("@/components/settings/ApiKeysSettingsTab").then((m) => ({ default: m.ApiKeysSettingsTab }))),
    "webhooks": lazyWithRetry(() => import("@/components/settings/WebhooksSection").then((m) => ({ default: m.WebhooksSection }))),
    "scanner": lazyWithRetry(() => import("@/components/settings/scanner/ScannerSettingsTab").then((m) => ({ default: m.ScannerSettingsTab }))),
    "autosign": lazyWithRetry(() => import("@/components/settings/autosign/AutosignSettingsTab").then((m) => ({ default: m.AutosignSettingsTab }))),
    "audit-logs": lazyWithRetry(() => import("@/components/settings/AuditLogsSection").then((m) => ({ default: m.AuditLogsSection }))),
    "notifications": lazyWithRetry(() => import("@/components/settings/notifications/NotificationsSettingsTab").then((m) => ({ default: m.NotificationsSettingsTab }))),
    "assistant": lazyWithRetry(() => import("@/components/settings/small-settings-sections").then((m) => ({ default: m.AgentRulesSettingsTab }))),
}

/** Lists whose load is answered 403 show "no access" instead of an empty list. */
const FORBIDDEN_GUARDED: ReadonlySet<SettingsTab> = new Set(["brands", "locations", "bays", "labor"])

/** Same card as most sections, so the page keeps its shape while the code loads. */
function SectionLoading() {
    return (
        <div data-testid="settings-section-loading" className="rounded-lg border bg-card p-4 shadow-sm sm:p-6">
            <SettingsTabLoadingState />
        </div>
    )
}

export function SettingsSectionPanel({ section }: { section: SettingsTab }) {
    const Section = SECTIONS[section]
    return (
        // The key gives every section its own boundary: the new header never stands above the old section.
        <React.Suspense key={section} fallback={<SectionLoading />}>
            {FORBIDDEN_GUARDED.has(section) ? (
                <SettingsForbiddenGuard section={section}><Section /></SettingsForbiddenGuard>
            ) : (
                <Section />
            )}
        </React.Suspense>
    )
}

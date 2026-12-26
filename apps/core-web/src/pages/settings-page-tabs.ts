import type { LucideIcon } from "lucide-react"
import {
    Banknote,
    Bell,
    Building2,
    Car,
    CalendarCheck,
    CircleDot,
    Clock,
    FileUp,
    Hammer,
    KeyRound,
    Webhook,
    ScanBarcode,
    Bot,
    Landmark,
    Languages,
    Layers,
    MapPin,
    Percent,
    ScrollText,
    SlidersHorizontal,
    Tag,
    UserCheck,
    Users,
    Warehouse,
    PenLine,
    Wrench,
} from "lucide-react"
import { can, canAny, type Access, type PermissionId } from "@/access/access"
import type settings from "../../../../locales/de/settings.json"

const SETTINGS_TABS = ["finance", "cash-registers", "voice-translation", "revenue-groups", "brands", "legal-entities", "sites", "locations", "employees", "bays", "hours", "labor", "vehicle-data", "margin-rules", "data-import", "custom-fields", "online-booking", "tyre-storage", "team", "api-keys", "webhooks", "scanner", "autosign", "audit-logs", "notifications", "assistant"] as const
export type SettingsTab = typeof SETTINGS_TABS[number]

const SETTINGS_TAB_SET: ReadonlySet<string> = new Set(SETTINGS_TABS)

export const ADMIN_ONLY_TABS: ReadonlySet<SettingsTab> = new Set(["legal-entities", "sites", "vehicle-data", "margin-rules", "data-import", "custom-fields", "team", "api-keys", "webhooks", "scanner", "autosign", "audit-logs", "assistant"])

/** Members who manage the settings always see the switch; readers only once online booking is on. */
export function canSeeOnlineBookingTab(access: Access | null | undefined, onlineBookingEnabled: boolean): boolean {
    if (can(access, "online_booking.settings.manage")) return true
    return can(access, "online_booking.settings.read") && onlineBookingEnabled
}

/** Tyre storage settings follow the catalogue permission of the API (owners, admins and advisors hold it; mechanics never). */
export function canSeeTyreSettingsTab(access: Access | null | undefined): boolean {
    return can(access, "tyre.settings.read")
}

/** Tabs gated by the read permission of their API; a member without it gets no entry and no deep link. */
const TAB_READ_PERMISSION: Partial<Record<SettingsTab, PermissionId>> = {
    "cash-registers": "cash_register.read",
    brands: "brand.read",
    employees: "employee.read",
    bays: "bay.read",
    labor: "labor.read",
    locations: "stock.location.read",
    hours: "workshop.settings.read",
    "voice-translation": "voice_translation.settings.read",
    autosign: "settings.integrations.autosign.manage",
    assistant: "agent.policy.read",
}

/** Any of these lets the member change the tab; without one the tab is shown read-only. */
const TAB_WRITE_PERMISSIONS: Partial<Record<SettingsTab, readonly PermissionId[]>> = {
    brands: ["brand.create", "brand.update", "brand.delete"],
    bays: ["bay.create", "bay.update", "bay.delete"],
    labor: ["labor.category.manage", "labor.operation.manage"],
    locations: ["stock.location.manage"],
    hours: ["workshop.settings.update"],
    "online-booking": ["online_booking.settings.manage", "online_booking.appointment_type.manage"],
    "tyre-storage": ["tyre.settings.update"],
}

export function canReadTab(access: Access | null | undefined, tab: SettingsTab): boolean {
    const permission = TAB_READ_PERMISSION[tab]
    return permission ? can(access, permission) : true
}

export function isTabReadOnly(access: Access | null | undefined, tab: SettingsTab): boolean {
    const permissions = TAB_WRITE_PERMISSIONS[tab]
    return permissions ? !canAny(access, permissions) : false
}

/** Whether a redirect away from the section deserves the "restricted" toast (admin-only or unreadable tab). */
export function isRestrictedSection(section: string, access: Access | null | undefined, canManage: boolean): boolean {
    if (!isValidSettingsTab(section)) return false
    return (ADMIN_ONLY_TABS.has(section) && !canManage) || !canReadTab(access, section)
}

/** Admin-only sections get a toast that names who may open them. */
export function isAdminOnlyRestriction(section: string, canManage: boolean): boolean {
    return isValidSettingsTab(section) && ADMIN_ONLY_TABS.has(section) && !canManage
}

export function getVisibleTabs(canManage: boolean, customFieldsEnabled = false, onlineBookingVisible = false, tyreSettingsVisible = canManage): readonly SettingsTab[] {
    return SETTINGS_TABS.filter((tab) => {
        if (!canManage && ADMIN_ONLY_TABS.has(tab)) return false
        if (tab === "custom-fields" && !customFieldsEnabled) return false
        if (tab === "online-booking" && !onlineBookingVisible) return false
        if (tab === "tyre-storage" && !tyreSettingsVisible) return false
        return true
    })
}

type SettingsSessionFlags = {
    customFieldsEnabled?: boolean
    onlineBookingEnabled?: boolean
}

/** Tabs the signed-in session may open; a missing session sees the non-admin set. */
export function getVisibleTabsForSession(session: SettingsSessionFlags | undefined, access: Access | null | undefined, canManage: boolean): readonly SettingsTab[] {
    return getVisibleTabs(
        canManage,
        Boolean(session?.customFieldsEnabled),
        canSeeOnlineBookingTab(access, Boolean(session?.onlineBookingEnabled)),
        canSeeTyreSettingsTab(access),
    ).filter((tab) => canReadTab(access, tab))
}

export function isValidSettingsTab(value: string | null | undefined): value is SettingsTab {
    return Boolean(value && SETTINGS_TAB_SET.has(value))
}

export function getSettingsSectionPath(tab: SettingsTab): string {
    return `/settings/${tab}`
}

export function resolveLegacySettingsRedirect(search: string, hash = ""): string | null {
    const params = new URLSearchParams(search)
    if (!params.has("tab")) return null
    const rawTab = params.get("tab")
    if (!isValidSettingsTab(rawTab)) {
        return "/settings"
    }
    params.delete("tab")
    const nextSearch = params.toString()
    return `${getSettingsSectionPath(rawTab)}${nextSearch ? `?${nextSearch}` : ""}${hash}`
}

export type SettingsGroupId = "company" | "workshop" | "finance" | "system"

export type SettingsGroupDefinition = {
    id: SettingsGroupId
    labelKey: `groups.${keyof typeof settings.groups}`
    tabs: readonly SettingsTab[]
}

export const SETTINGS_GROUPS: readonly SettingsGroupDefinition[] = [
    {
        id: "company",
        labelKey: "groups.company",
        tabs: ["legal-entities", "sites", "brands", "employees", "team"],
    },
    {
        id: "workshop",
        labelKey: "groups.workshop",
        tabs: ["bays", "hours", "labor", "locations", "vehicle-data", "online-booking", "tyre-storage"],
    },
    {
        id: "finance",
        labelKey: "groups.finance",
        tabs: ["finance", "cash-registers", "revenue-groups", "margin-rules"],
    },
    {
        id: "system",
        labelKey: "groups.system",
        tabs: ["assistant", "voice-translation", "data-import", "api-keys", "webhooks", "scanner", "autosign", "audit-logs", "notifications", "custom-fields"],
    },
]

export type SettingsSectionMeta = {
    labelKey: `tabs.${keyof typeof settings.tabs}`
    descriptionKey: `descriptions.${keyof typeof settings.descriptions}`
    keywordsKey: `keywords.${keyof typeof settings.keywords}`
    icon: LucideIcon
}

export const SETTINGS_SECTION_META: Record<SettingsTab, SettingsSectionMeta> = {
    "legal-entities": { labelKey: "tabs.legalEntities", descriptionKey: "descriptions.legalEntities", keywordsKey: "keywords.legalEntities", icon: Building2 },
    "sites": { labelKey: "tabs.sites", descriptionKey: "descriptions.sites", keywordsKey: "keywords.sites", icon: MapPin },
    "brands": { labelKey: "tabs.brands", descriptionKey: "descriptions.brands", keywordsKey: "keywords.brands", icon: Tag },
    "employees": { labelKey: "tabs.employees", descriptionKey: "descriptions.employees", keywordsKey: "keywords.employees", icon: UserCheck },
    "team": { labelKey: "tabs.team", descriptionKey: "descriptions.team", keywordsKey: "keywords.team", icon: Users },
    "bays": { labelKey: "tabs.bays", descriptionKey: "descriptions.bays", keywordsKey: "keywords.bays", icon: Wrench },
    "hours": { labelKey: "tabs.hours", descriptionKey: "descriptions.hours", keywordsKey: "keywords.hours", icon: Clock },
    "labor": { labelKey: "tabs.labor", descriptionKey: "descriptions.labor", keywordsKey: "keywords.labor", icon: Hammer },
    "locations": { labelKey: "tabs.locations", descriptionKey: "descriptions.locations", keywordsKey: "keywords.locations", icon: Warehouse },
    "vehicle-data": { labelKey: "tabs.vehicleData", descriptionKey: "descriptions.vehicleData", keywordsKey: "keywords.vehicleData", icon: Car },
    "finance": { labelKey: "tabs.finance", descriptionKey: "descriptions.finance", keywordsKey: "keywords.finance", icon: Landmark },
    "cash-registers": { labelKey: "tabs.cashRegisters", descriptionKey: "descriptions.cashRegisters", keywordsKey: "keywords.cashRegisters", icon: Banknote },
    "revenue-groups": { labelKey: "tabs.revenueGroups", descriptionKey: "descriptions.revenueGroups", keywordsKey: "keywords.revenueGroups", icon: Layers },
    "margin-rules": { labelKey: "tabs.marginRules", descriptionKey: "descriptions.marginRules", keywordsKey: "keywords.marginRules", icon: Percent },
    "voice-translation": { labelKey: "tabs.voiceTranslation", descriptionKey: "descriptions.voiceTranslation", keywordsKey: "keywords.voiceTranslation", icon: Languages },
    "data-import": { labelKey: "tabs.dataImport", descriptionKey: "descriptions.dataImport", keywordsKey: "keywords.dataImport", icon: FileUp },
    "api-keys": { labelKey: "tabs.apiKeys", descriptionKey: "descriptions.apiKeys", keywordsKey: "keywords.apiKeys", icon: KeyRound },
    "webhooks": { labelKey: "tabs.webhooks", descriptionKey: "descriptions.webhooks", keywordsKey: "keywords.webhooks", icon: Webhook },
    "scanner": { labelKey: "tabs.scanner", descriptionKey: "descriptions.scanner", keywordsKey: "keywords.scanner", icon: ScanBarcode },
    "autosign": { labelKey: "tabs.autosign", descriptionKey: "descriptions.autosign", keywordsKey: "keywords.autosign", icon: PenLine },
    "audit-logs": { labelKey: "tabs.auditLogs", descriptionKey: "descriptions.auditLogs", keywordsKey: "keywords.auditLogs", icon: ScrollText },
    "assistant": { labelKey: "tabs.assistant", descriptionKey: "descriptions.assistant", keywordsKey: "keywords.assistant", icon: Bot },
    "notifications": { labelKey: "tabs.notifications", descriptionKey: "descriptions.notifications", keywordsKey: "keywords.notifications", icon: Bell },
    "custom-fields": { labelKey: "tabs.customFields", descriptionKey: "descriptions.customFields", keywordsKey: "keywords.customFields", icon: SlidersHorizontal },
    "tyre-storage": { labelKey: "tabs.tyreStorage", descriptionKey: "descriptions.tyreStorage", keywordsKey: "keywords.tyreStorage", icon: CircleDot },
    "online-booking": { labelKey: "tabs.onlineBooking", descriptionKey: "descriptions.onlineBooking", keywordsKey: "keywords.onlineBooking", icon: CalendarCheck },
}

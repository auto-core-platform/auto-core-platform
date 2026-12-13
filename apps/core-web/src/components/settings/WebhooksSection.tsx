import { useTranslation } from "react-i18next"
import { Webhook } from "lucide-react"

import { useAuthSession } from "@/api/auth-session"
import { WebhooksSettingsTab } from "@/components/settings/WebhooksSettingsTab"

/** Webhooks stay reachable for managers; without the platform flag public_api_write the page explains why it is locked. */
export function WebhooksSection() {
    const { t } = useTranslation(["settings"])
    const { data: session } = useAuthSession()
    if (session?.publicApiWriteEnabled === true) return <WebhooksSettingsTab />
    return (
        <div
            role="status"
            data-testid="webhooks-not-enabled"
            className="flex items-start gap-3 rounded-lg border bg-card p-4 sm:p-6"
        >
            <Webhook className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="space-y-1">
                <p className="font-medium">{t("webhooks.notEnabled.title")}</p>
                <p className="text-sm text-muted-foreground">{t("webhooks.notEnabled.description")}</p>
            </div>
        </div>
    )
}

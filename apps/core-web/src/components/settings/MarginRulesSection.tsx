import { MarginRulesTab } from "@/components/settings/MarginRulesTab"
import { PartsPricingSection } from "@/components/settings/parts-pricing/PartsPricingSection"

export function MarginRulesSection() {
    return (
        <div className="space-y-8">
            <MarginRulesTab />
            <PartsPricingSection />
        </div>
    )
}

import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { formatTenantMemberRole } from "@/lib/i18n";

export type SiteMemberCardItem = {
  id: string;
  userId: string;
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  role: string;
};

export function siteMemberName(
  member: Pick<SiteMemberCardItem, "email" | "firstName" | "lastName">,
) {
  return [member.firstName, member.lastName].filter(Boolean).join(" ").trim();
}

type SiteMemberCardsProps = {
  members: SiteMemberCardItem[];
  disabled: boolean;
  onRemove: (member: SiteMemberCardItem) => void;
};

/** Phone layout: one card per member, the full e-mail wraps instead of being cut off. */
export function SiteMemberCards({
  members,
  disabled,
  onRemove,
}: SiteMemberCardsProps) {
  const { t } = useTranslation("settings");
  return (
    <ul className="space-y-3 md:hidden" data-testid="site-member-cards">
      {members.map((member) => {
        const name = siteMemberName(member);
        return (
          <li
            key={member.id}
            className="space-y-2 rounded-md border p-3"
            data-testid="site-member-card"
          >
            <div className="min-w-0">
              {name ? <p className="font-medium">{name}</p> : null}
              <p className="break-all text-sm text-muted-foreground">
                {member.email}
              </p>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium">
                {formatTenantMemberRole(member.role)}
              </span>
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                disabled={disabled}
                aria-label={t("sites.memberships.removeAria", {
                  name: name || member.email,
                })}
                onClick={() => onRemove(member)}
              >
                {t("sites.memberships.remove")}
              </Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

import * as React from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { getErrorMessage } from "@/lib/error-utils";

import { useTenantMembers } from "@/api/tenant-members";
import {
  useAddSiteMembership,
  useAdminSites,
  useRemoveSiteMembership,
  useSiteMemberships,
} from "@/api/site-admin";
import { SiteFormDialog } from "@/components/settings/site-form-dialog";
import { useSiteEditor } from "@/components/settings/use-site-editor";
import {
  DeactivateSiteDialog,
  SiteActions,
} from "@/components/settings/site-actions";
import { SitesTable } from "@/components/settings/sites-table";
import {
  SiteMemberCards,
  siteMemberName,
} from "@/components/settings/site-member-cards";
import { RemoveMembershipDialog } from "@/components/settings/remove-membership-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatTenantMemberRole } from "@/lib/i18n";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { SettingsTabLoadingState } from "@/components/settings/settings-tab-shared";
import { TruncatedValueTooltip } from "@/components/ui/tooltip";

type SiteMember = {
  email: string;
  firstName?: string | null;
  lastName?: string | null;
};

function memberLabel(member: SiteMember) {
  const fullName = [member.firstName, member.lastName]
    .filter(Boolean)
    .join(" ")
    .trim();
  return fullName ? `${fullName} (${member.email})` : member.email;
}

/** max-w-px holds the column at the leftover width, so the label truncates instead of breaking inside the address. */
function SiteMemberCell({ user }: { user: SiteMember }) {
  const label = memberLabel(user);
  return (
    <TableCell className="max-w-px">
      <TruncatedValueTooltip value={label}>
        <span className="block truncate" title={label}>
          {label}
        </span>
      </TruncatedValueTooltip>
    </TableCell>
  );
}

export function SitesSettingsTab() {
  const { t } = useTranslation("settings");
  const { data: sites, isLoading: areSitesLoading } = useAdminSites(true);
  const { data: tenantMembers } = useTenantMembers({
    includeInactive: false,
    limit: 100,
  });
  const [selectedSiteId, setSelectedSiteId] = React.useState<string | null>(
    null,
  );
  const { data: memberships, isLoading: areMembershipsLoading } =
    useSiteMemberships(selectedSiteId);
  const addMembership = useAddSiteMembership();
  const removeMembership = useRemoveSiteMembership();
  const [userToAdd, setUserToAdd] = React.useState("");
  const [memberToRemove, setMemberToRemove] = React.useState<{
    userId: string;
    name: string;
    role: string;
  } | null>(null);
  const [confirmDeactivate, setConfirmDeactivate] = React.useState(false);
  const editor = useSiteEditor((site) => setSelectedSiteId(site.id));

  React.useEffect(() => {
    if (!selectedSiteId && sites?.length) {
      setSelectedSiteId(sites[0].id);
    }
  }, [selectedSiteId, sites]);

  const selectedSite =
    sites?.find((site) => site.id === selectedSiteId) ?? null;
  const memberIdsOnSite = new Set(
    (memberships ?? []).map((membership) => membership.user_id),
  );
  const availableMembers = (tenantMembers?.data ?? []).filter(
    (member) => member.isActive && !memberIdsOnSite.has(member.userId),
  );

  const noMembersLeft = Boolean(tenantMembers) && availableMembers.length === 0;

  const handleAddMembership = async () => {
    if (!selectedSiteId || !userToAdd) return;

    try {
      await addMembership.mutateAsync({
        siteId: selectedSiteId,
        userId: userToAdd,
      });
      toast.success(t("sites.toast.added"));
      setUserToAdd("");
    } catch (error) {
      toast.error(getErrorMessage(error, t("sites.toast.addFailed")));
    }
  };

  const handleRemoveMembership = async (userId: string) => {
    if (!selectedSiteId) return;

    try {
      await removeMembership.mutateAsync({ siteId: selectedSiteId, userId });
      toast.success(t("sites.toast.removed"));
    } catch (error) {
      toast.error(getErrorMessage(error, t("sites.toast.removeFailed")));
    }
  };

  if (areSitesLoading) {
    return <SettingsTabLoadingState className="min-h-[200px]" />;
  }

  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <Button type="button" onClick={editor.openCreate}>
          {t("sites.createButton")}
        </Button>
      </div>

      <SitesTable
        sites={sites ?? []}
        selectedSiteId={selectedSiteId}
        onSelect={setSelectedSiteId}
      />

      {selectedSite ? (
        <div className="space-y-4 rounded-lg border bg-card p-6 shadow-sm">
          <div>
            <h2 className="font-medium">
              {t("sites.memberships.title", { name: selectedSite.name })}
              <span className="ml-2 font-mono text-sm text-muted-foreground">
                {selectedSite.code}
              </span>
            </h2>
            <SiteActions
              site={selectedSite}
              onEdit={() => editor.openEdit(selectedSite)}
              onDeactivate={() => setConfirmDeactivate(true)}
              onReactivate={() => void editor.setActive(selectedSite, true)}
            />
          </div>

          <div className="flex flex-col gap-3 md:flex-row md:items-end">
            <div className="grid flex-1 gap-2">
              <Label htmlFor="site-member-add">
                {t("sites.memberships.addLabel")}
              </Label>
              <Select
                value={userToAdd}
                onValueChange={setUserToAdd}
                disabled={noMembersLeft}
              >
                <SelectTrigger id="site-member-add">
                  <SelectValue
                    placeholder={t("sites.memberships.addPlaceholder")}
                  />
                </SelectTrigger>
                <SelectContent>
                  {availableMembers.map((member) => (
                    <SelectItem key={member.userId} value={member.userId}>
                      {memberLabel(member)} —{" "}
                      {formatTenantMemberRole(member.role)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {noMembersLeft ? (
                <p
                  className="text-sm text-muted-foreground"
                  data-testid="site-members-all-assigned"
                >
                  {t("sites.memberships.allAssignedHint")}{" "}
                  <Link
                    to="/settings/team"
                    className="inline-flex min-h-11 items-center font-medium text-primary underline"
                  >
                    {t("sites.memberships.invite")}
                  </Link>
                </p>
              ) : null}
            </div>
            <Button
              type="button"
              disabled={!userToAdd || addMembership.isPending}
              onClick={() => void handleAddMembership()}
            >
              {t("sites.memberships.addButton")}
            </Button>
          </div>

          {areMembershipsLoading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t("sites.memberships.loading")}
            </div>
          ) : (
            <>
              <SiteMemberCards
                members={(memberships ?? []).map((membership) => ({
                  id: membership.id,
                  userId: membership.user_id,
                  email: membership.user.email,
                firstName: membership.user.firstName,
                lastName: membership.user.lastName,
                  role: membership.tenantMember.role,
                }))}
                disabled={removeMembership.isPending}
                onRemove={(member) =>
                  setMemberToRemove({
                    userId: member.userId,
                    name: memberLabel(member),
                    role: member.role,
                  })
                }
              />
              <div className="hidden md:block">
                <Table scrollCue>
                  <TableHeader>
                    <TableRow>
                      <TableHead>
                        {t("sites.memberships.columns.user")}
                      </TableHead>
                      <TableHead>
                        {t("sites.memberships.columns.tenantRole")}
                      </TableHead>
                      <TableHead className="text-right">
                        {t("sites.memberships.columns.actions")}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(memberships ?? []).map((membership) => (
                      <TableRow key={membership.id}>
                        <SiteMemberCell user={membership.user} />
                        <TableCell>
                          {formatTenantMemberRole(membership.tenantMember.role)}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={removeMembership.isPending}
                            aria-label={t("sites.memberships.removeAria", {
                              name:
                                siteMemberName(membership.user) ||
                                membership.user.email,
                            })}
                            onClick={() =>
                              setMemberToRemove({
                                userId: membership.user_id,
                                name: memberLabel(membership.user),
                                role: membership.tenantMember.role,
                              })
                            }
                          >
                            {t("sites.memberships.remove")}
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </>
          )}
        </div>
      ) : null}

      <SiteFormDialog
        open={editor.mode !== null}
        mode={editor.mode ?? "create"}
        form={editor.form}
        legalEntities={editor.legalEntities}
        codeError={editor.codeError}
        isPending={editor.isPending}
        onChange={editor.setForm}
        onOpenChange={(open) => !open && editor.close()}
        onSubmit={() => void editor.submit()}
      />

      <RemoveMembershipDialog
        member={memberToRemove}
        siteName={selectedSite?.name}
        onClose={() => setMemberToRemove(null)}
        onConfirm={(userId) => void handleRemoveMembership(userId)}
      />

      <DeactivateSiteDialog
        siteName={selectedSite?.name}
        open={confirmDeactivate}
        onOpenChange={setConfirmDeactivate}
        onConfirm={() => {
          if (selectedSite) void editor.setActive(selectedSite, false);
        }}
      />
    </div>
  );
}

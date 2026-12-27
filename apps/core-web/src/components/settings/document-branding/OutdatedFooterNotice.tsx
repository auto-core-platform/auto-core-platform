import * as React from "react";
import { useTranslation } from "react-i18next";

import { useAccess } from "@/access/use-access";
import {
  useDocumentBrandFooterStatus,
  useUpdateDocumentBrandFooter,
} from "@/api/document-branding";
import type { LegalEntityRecord } from "@/api/site-admin";
import { WARNING } from "@/components/status/status-class-map";
import { Button } from "@/components/ui/button";
import { createReplaceFooterAction } from "@/features/actions/document-branding-actions";
import { RegistryActionButton } from "@/features/actions/RegistryActionButton";
import { usePublishPageActions } from "@/features/actions/use-current-record-actions";
import { getErrorMessage } from "@/lib/error-utils";
import { cn } from "@/lib/utils";

const NO_RECORD = {};

type NoticeProps = {
  entity: LegalEntityRecord;
  disabled?: boolean;
  /** Jumps to the footer field; only where the field is on screen. */
  onAdjust?: () => void;
};

/** The server decides, so the notice survives reloads and shows for every admin until the footer is current. */
export function OutdatedFooterNotice(props: NoticeProps) {
  const { entity } = props;
  const sellerVersion = JSON.stringify([
    entity.name,
    entity.address_street,
    entity.address_line2,
    entity.address_zip,
    entity.address_city,
    entity.vat_id,
  ]);
  const status = useDocumentBrandFooterStatus(entity.id, sellerVersion);
  if (!status.data?.outdated) return null;
  return <OutdatedFooterHint {...props} />;
}

function OutdatedFooterHint({ entity, disabled, onAdjust }: NoticeProps) {
  const { t } = useTranslation("settings");
  const access = useAccess();
  const { mutate, isPending, error } = useUpdateDocumentBrandFooter(entity.id);
  const action = React.useMemo(() => createReplaceFooterAction(t), [t]);
  const definitions = React.useMemo(() => [action], [action]);
  const runContext = React.useMemo(
    () => ({ replaceFooter: () => mutate() }),
    [mutate],
  );
  usePublishPageActions(definitions, NO_RECORD, runContext, access);
  return (
    <div
      role="status"
      data-testid="brand-footer-stale-hint"
      className={cn("flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm", WARNING)}
    >
      <span>{t("documentBranding.footerStale.message")}</span>
      <RegistryActionButton
        action={action}
        record={NO_RECORD}
        runContext={runContext}
        access={access}
        type="button"
        variant="outline"
        size="sm"
        className="min-h-11"
        showIcon={false}
        loading={isPending}
        disabled={disabled}
      />
      {onAdjust ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-11"
          onClick={onAdjust}
          data-action-exempt="ui-state"
        >
          {t("documentBranding.footerStale.action")}
        </Button>
      ) : null}
      {error ? (
        <p role="alert" className="w-full text-destructive">
          {getErrorMessage(error, t("documentBranding.footerStale.failed"))}
        </p>
      ) : null}
    </div>
  );
}

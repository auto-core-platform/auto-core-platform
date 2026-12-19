import { PauseCircle, Settings2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Access } from "@/access/access";
import type {
  AutosignConnection,
  AutosignFailedRequest,
  AutosignTestResult,
} from "@/api/autosign-connections";
import {
  autosignEnableBlockedReason,
  createAutosignConnectionActions,
  type AutosignConnectionContext,
} from "@/features/actions/autosign-connection-actions";
import { ENTITY_ACTION_IDS as ids } from "@/features/actions/entity-action";
import { RegistryActionByIdButton } from "@/features/actions/RegistryActionButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DisabledReason,
  disabledReasonDescribedBy,
} from "@/components/ui/disabled-reason";
import { formatDateTime } from "@/lib/format";
import { AutosignFailedRequests } from "./AutosignFailedRequests";
import { pausedReasonKey, TEST_STATUS_COPY } from "./autosign-view";

type Props = {
  connection: AutosignConnection;
  access: Access;
  context: AutosignConnectionContext;
  onOpenSetup: (connection: AutosignConnection) => void;
  onRetryFailed: (
    connection: AutosignConnection,
    request: AutosignFailedRequest,
  ) => void;
  testResult: AutosignTestResult | undefined;
  busy: boolean;
};

const ROW_ACTIONS = [
  ids.autosignConnectionTest,
  ids.autosignConnectionConfirmAvv,
  ids.autosignConnectionEnable,
  ids.autosignConnectionDisable,
  ids.autosignConnectionReplaceKey,
  ids.autosignConnectionRetire,
];

function PausedNotice({ connection }: { connection: AutosignConnection }) {
  const { t } = useTranslation("settings");
  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-md border p-3 text-sm"
      data-testid="autosign-paused"
    >
      <PauseCircle
        className="mt-0.5 h-4 w-4 shrink-0 text-destructive"
        aria-hidden="true"
      />
      <div className="min-w-0 space-y-1">
        <p className="font-medium text-destructive">
          {t("autosign.paused.title")}
        </p>
        <p className="text-muted-foreground">
          {t("autosign.paused.since", {
            date: formatDateTime(connection.pausedAt ?? ""),
          })}{" "}
          {t(
            `autosign.paused.reason.${pausedReasonKey(connection.pausedReason)}`,
          )}
        </p>
        <p className="text-muted-foreground">{t("autosign.paused.auto")}</p>
      </div>
    </div>
  );
}

function TestResult({ result }: { result: AutosignTestResult }) {
  const { t } = useTranslation("settings");
  const ok = result.status === "CONNECTED";
  return (
    <div
      className="space-y-2 rounded-md border p-3 text-sm"
      data-testid="autosign-test-result"
    >
      <p
        role="status"
        className={
          ok ? "font-medium text-success" : "font-medium text-destructive"
        }
      >
        {t(`autosign.test.${TEST_STATUS_COPY[result.status]}`)}
      </p>
      {ok ? (
        result.clients.length === 0 ? (
          <p className="text-muted-foreground">
            {t("autosign.test.noTablets")}
          </p>
        ) : (
          <ul className="space-y-1" aria-label={t("autosign.test.tablets")}>
            {result.clients.map((client) => (
              <li
                key={client.id}
                className="flex min-h-8 items-center justify-between gap-2"
              >
                <span className="min-w-0 break-words">
                  {client.name}
                  {client.type === "GROUP"
                    ? ` (${t("autosign.test.group")})`
                    : ""}
                </span>
                <Badge variant={client.active ? "default" : "secondary"}>
                  {client.active
                    ? t("autosign.test.active")
                    : t("autosign.test.inactive")}
                </Badge>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </div>
  );
}

function ConnectionHeader({
  connection,
  retired,
}: {
  connection: AutosignConnection;
  retired: boolean;
}) {
  const { t } = useTranslation("settings");
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <h3 className="break-words font-medium">
          {connection.legalEntityName}
        </h3>
        <p className="break-all text-xs text-muted-foreground">
          {connection.baseUrl}
        </p>
        <p className="break-all text-xs text-muted-foreground">
          {t("autosign.fields.apiUser")}:{" "}
          <code className="font-mono">{connection.apiUserId}</code>
        </p>
        <p className="text-xs text-muted-foreground">
          {connection.apiKeyChangedAt
            ? t("autosign.keyStoredAt", {
                date: formatDateTime(connection.apiKeyChangedAt),
              })
            : t("autosign.keyStored")}
        </p>
        <p className="text-xs text-muted-foreground">
          {connection.avvConfirmedAt
            ? t("autosign.avvConfirmed", {
                date: formatDateTime(connection.avvConfirmedAt),
                user: connection.avvConfirmedByEmail ?? "–",
              })
            : t("autosign.avvMissing")}
        </p>
      </div>
      <Badge variant={connection.enabled ? "default" : "secondary"}>
        {retired
          ? t("autosign.status.retired")
          : connection.enabled
            ? t("autosign.status.enabled")
            : t("autosign.status.disabled")}
      </Badge>
    </div>
  );
}

export function AutosignConnectionCard({
  connection,
  access,
  context,
  onOpenSetup,
  onRetryFailed,
  testResult,
  busy,
}: Props) {
  const { t } = useTranslation("settings");
  const actions = createAutosignConnectionActions(t);
  const retired = connection.retiredAt !== null;
  const enableReason =
    !retired && !connection.enabled
      ? autosignEnableBlockedReason(connection, t)
      : undefined;
  const reasonId = `autosign-enable-reason-${connection.id}`;

  return (
    <section
      className="space-y-4 rounded-lg border bg-card p-4 sm:p-6"
      aria-label={connection.legalEntityName}
    >
      <ConnectionHeader connection={connection} retired={retired} />
      {!retired && connection.pausedAt ? (
        <PausedNotice connection={connection} />
      ) : null}
      {retired ? (
        <p className="text-sm text-muted-foreground">
          {t("autosign.retiredAt", {
            date: formatDateTime(connection.retiredAt ?? ""),
          })}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {ROW_ACTIONS.map((actionId) => (
              <RegistryActionByIdButton
                key={actionId}
                definitions={actions}
                actionId={actionId}
                record={connection}
                runContext={context}
                access={access}
                className={
                  actionId === ids.autosignConnectionRetire
                    ? "min-h-11 text-destructive"
                    : "min-h-11"
                }
                variant="outline"
                disabled={busy}
                aria-describedby={
                  actionId === ids.autosignConnectionEnable
                    ? disabledReasonDescribedBy(reasonId, enableReason)
                    : undefined
                }
              />
            ))}
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              data-action-exempt="ui-state"
              onClick={() => onOpenSetup(connection)}
            >
              <Settings2 className="mr-2 h-4 w-4" aria-hidden="true" />
              {t("autosign.actions.setup")}
            </Button>
          </div>
          <DisabledReason id={reasonId} reason={enableReason} />
        </>
      )}
      {testResult ? <TestResult result={testResult} /> : null}
      {retired ? null : (
        <AutosignFailedRequests
          connection={connection}
          access={access}
          onRetry={(request) => onRetryFailed(connection, request)}
        />
      )}
    </section>
  );
}

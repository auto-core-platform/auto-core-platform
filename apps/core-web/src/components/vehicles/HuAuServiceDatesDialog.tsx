import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  useConvertHuAuServiceDates,
  useHuAuServiceDates,
  type HuAuServiceDate,
} from "@/api/hu-au";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DisabledReason,
  disabledReasonDescribedBy,
} from "@/components/ui/disabled-reason";
import { InfoHint } from "@/components/ui/info-hint";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { getErrorMessage } from "@/lib/error-utils";
import { formatIsoDateOnly, formatOdometerKm } from "@/lib/format";

const REASON_ID = "hu-au-convert-reason";

function ServiceDateRow({
  row,
  checked,
  onToggle,
}: {
  row: HuAuServiceDate;
  checked: boolean;
  onToggle: (noticeId: string, checked: boolean) => void;
}) {
  const details = [
    formatIsoDateOnly(row.due_date),
    row.due_mileage === null ? null : formatOdometerKm(row.due_mileage),
    row.external_ref,
  ].filter(Boolean);
  return (
    <li>
      <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border p-3 text-sm">
        <Checkbox
          checked={checked}
          onCheckedChange={(value) => onToggle(row.notice_id, value === true)}
        />
        <span className="min-w-0 space-y-0.5 break-words">
          <span className="block font-medium">
            {[row.plate, row.vehicle].filter(Boolean).join(" · ")}
          </span>
          {row.customer_name ? (
            <span className="block">{row.customer_name}</span>
          ) : null}
          <span className="block text-muted-foreground">
            {details.join(" · ")}
          </span>
          <span className="block">{row.title}</span>
          {row.note ? (
            <span className="block text-muted-foreground">{row.note}</span>
          ) : null}
        </span>
      </label>
    </li>
  );
}

/** Loading, error, empty or the rows with "select all shown". */
function ServiceDateList({
  query,
  selected,
  setSelected,
}: {
  query: ReturnType<typeof useHuAuServiceDates>;
  selected: ReadonlySet<string>;
  setSelected: (next: ReadonlySet<string>) => void;
}) {
  const { t } = useTranslation("vehicles");
  const rows = query.data?.data ?? [];
  if (query.isError) {
    return (
      <div role="alert" className="space-y-2 text-sm text-destructive">
        <p>{t("huAu.convert.loadError")}</p>
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          data-action-exempt="ui-state"
          onClick={() => void query.refetch()}
        >
          {t("huAu.convert.retry")}
        </Button>
      </div>
    );
  }
  if (!query.data) {
    return (
      <p
        role="status"
        className="flex items-center gap-2 text-sm text-muted-foreground"
      >
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        {t("huAu.convert.loading")}
      </p>
    );
  }
  if (rows.length === 0)
    return (
      <p className="text-sm text-muted-foreground">{t("huAu.convert.empty")}</p>
    );
  const toggle = (noticeId: string, checked: boolean) => {
    const next = new Set(selected);
    if (checked) next.add(noticeId);
    else next.delete(noticeId);
    setSelected(next);
  };
  const allShown = rows.every((row) => selected.has(row.notice_id));
  return (
    <div className="space-y-2">
      <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 text-sm font-medium">
        <Checkbox
          checked={allShown}
          onCheckedChange={(value) => {
            const next = new Set(selected);
            for (const row of rows) {
              if (value === true) next.add(row.notice_id);
              else next.delete(row.notice_id);
            }
            setSelected(next);
          }}
        />
        {t("huAu.convert.selectAll")}
      </label>
      {query.data.total > rows.length ? (
        <p className="text-sm text-muted-foreground">
          {t("huAu.convert.shownOf", {
            shown: rows.length,
            total: query.data.total,
          })}
        </p>
      ) : null}
      <ul className="space-y-2">
        {rows.map((row) => (
          <ServiceDateRow
            key={row.notice_id}
            row={row}
            checked={selected.has(row.notice_id)}
            onToggle={toggle}
          />
        ))}
      </ul>
    </div>
  );
}

/** AUT-4309: preview of the imported SERVICE dates and conversion of the picked ones to HU/AU. */
export function HuAuServiceDatesDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(["vehicles", "common"]);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const query = useHuAuServiceDates(useDebouncedValue(search.trim(), 300));
  const convert = useConvertHuAuServiceDates();
  // Only rows on screen are converted, so nothing hidden by a search goes along.
  const noticeIds = (query.data?.data ?? [])
    .map((row) => row.notice_id)
    .filter((id) => selected.has(id));
  const reason =
    noticeIds.length === 0 ? t("vehicles:huAu.convert.noneSelected") : null;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (reason || convert.isPending) return;
    try {
      const result = await convert.mutateAsync(noticeIds);
      const converted = t("vehicles:huAu.convert.converted", {
        count: result.converted,
      });
      const skipped =
        result.skipped > 0
          ? ` · ${t("vehicles:huAu.convert.skipped", { count: result.skipped })}`
          : "";
      toast.success(`${converted}${skipped}`);
      onClose();
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t("vehicles:huAu.convert.failed")));
    }
  };

  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent
        fullScreenOnPhone
        className="sm:max-w-[560px]"
        aria-describedby={undefined}
      >
        <form onSubmit={(event) => void handleSubmit(event)}>
          <DialogHeader>
            <div className="flex items-center gap-2">
              <DialogTitle>{t("vehicles:huAu.convert.title")}</DialogTitle>
              <InfoHint label={t("vehicles:huAu.convert.hintAria")}>
                {t("vehicles:huAu.convert.info")}
              </InfoHint>
            </div>
          </DialogHeader>
          <div className="space-y-3">
            <Input
              type="search"
              className="min-h-11"
              aria-label={t("vehicles:huAu.convert.search")}
              placeholder={t("vehicles:huAu.convert.search")}
              maxLength={100}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <ServiceDateList
              query={query}
              selected={selected}
              setSelected={setSelected}
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={onClose}
            >
              {t("common:actions.cancel")}
            </Button>
            <div className="flex flex-col gap-1 sm:items-end">
              <Button
                type="submit"
                className="min-h-11"
                disabled={Boolean(reason) || convert.isPending}
                aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
              >
                {convert.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : null}
                {t("vehicles:huAu.convert.submit", { count: noticeIds.length })}
              </Button>
              <DisabledReason id={REASON_ID} reason={reason} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

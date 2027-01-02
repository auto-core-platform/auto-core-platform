import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Access } from "@/access/access";
import { createHuAuConvertAction } from "@/features/actions/hu-au-actions";
import { RegistryActionButton } from "@/features/actions/RegistryActionButton";
import { usePublishPageActions } from "@/features/actions/use-current-record-actions";
import { HuAuServiceDatesDialog } from "./HuAuServiceDatesDialog";

/** Opens the conversion of imported SERVICE dates on the HU/AU due list, also from Strg+K (AUT-4309). */
export function HuAuConvertButton({ access }: { access: Access }) {
  const { t } = useTranslation("vehicles");
  const [open, setOpen] = useState(false);
  const action = useMemo(() => createHuAuConvertAction(t), [t]);
  const definitions = useMemo(() => [action], [action]);
  const record = useMemo(() => ({ id: "hu-au" }), []);
  const runContext = useMemo(() => ({ open: () => setOpen(true) }), []);
  usePublishPageActions(definitions, record, runContext, access);

  return (
    <>
      <RegistryActionButton
        size="lg"
        variant="outline"
        className="min-h-11"
        action={action}
        record={record}
        runContext={runContext}
        access={access}
      />
      {open ? <HuAuServiceDatesDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

import type { TFunction } from "i18next";
import { ArrowRightLeft } from "lucide-react";
import { can } from "@/access/access";
import {
  ENTITY_ACTION_IDS,
  type EntityActionDefinition,
} from "./entity-action";

/** AUT-4309: pick imported SERVICE dates and make them HU/AU dates. */
export function createHuAuConvertAction(
  t: TFunction<"vehicles">,
): EntityActionDefinition<{ id: string }, { open: () => void }> {
  return {
    id: ENTITY_ACTION_IDS.vehicleHuAuConvert,
    kind: "run",
    label: t("huAu.convert.open"),
    icon: ArrowRightLeft,
    isAllowed: (access) => can(access, "vehicle.notice.manage"),
    isEnabled: () => true,
    run: (_record, { open }) => open(),
  };
}

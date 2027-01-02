import { useMemo, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import type { FlatNamespace } from "i18next";
import type { EffectiveCapabilities } from "@/api/auth-session";
import {
  getSessionInspectionContext,
  subscribeInspectionContext,
  type InspectionContext,
} from "@/lib/i18n/inspection-wording";

/** `pickerl_due.rule_id` of a German HU/AU date (AUT-4309). */
const HU_AU_RULE_ID = "de-hu-au";

export function isHuAuDue(due: unknown): boolean {
  return (
    (due as { rule_id?: string } | null | undefined)?.rule_id === HU_AU_RULE_ID
  );
}

/** The due list, its menu entry and dashboard cards exist for §57a and HU/AU. */
export function hasInspectionDueList(
  capabilities: EffectiveCapabilities | null | undefined,
): boolean {
  return capabilities?.pickerl57a === true || capabilities?.huAu === true;
}

/** 'huAu' for a German active site. */
export function useInspectionContext(): InspectionContext {
  return useSyncExternalStore(
    subscribeInspectionContext,
    getSessionInspectionContext,
  );
}

/** `useTranslation` whose `t` prefers the `_huAu` variant of a key for German users. */
export function useInspectionTranslation<
  N extends FlatNamespace | readonly FlatNamespace[],
>(ns: N) {
  const translation = useTranslation<N>(ns);
  const context = useInspectionContext();
  const baseT = translation.t;
  const t = useMemo(() => {
    if (!context) return baseT;
    const translate = baseT as unknown as (
      key: unknown,
      options?: object,
    ) => unknown;
    return ((key: unknown, options?: object) =>
      translate(key, { context, ...options })) as unknown as typeof baseT;
  }, [baseT, context]);
  return { t, i18n: translation.i18n, context };
}

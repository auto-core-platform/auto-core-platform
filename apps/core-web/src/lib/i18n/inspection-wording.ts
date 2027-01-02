import { useMemo, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import type { FlatNamespace } from "i18next";
import type { EffectiveCapabilities } from "@/api/auth-session";

/** AUT-4309: German HU/AU dates reuse the §57a screens; their texts are the `_huAu` key variants. */
export type InspectionContext = "huAu" | undefined;

let sessionContext: InspectionContext;
const listeners = new Set<() => void>();

/** Set from the loaded session; a store, so that texts outside the session's query provider can follow it. */
export function setSessionInspectionContext(context: InspectionContext) {
  if (context === sessionContext) return;
  sessionContext = context;
  listeners.forEach((listener) => listener());
}

export function getSessionInspectionContext(): InspectionContext {
  return sessionContext;
}

export function subscribeInspectionContext(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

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

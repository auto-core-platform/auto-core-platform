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

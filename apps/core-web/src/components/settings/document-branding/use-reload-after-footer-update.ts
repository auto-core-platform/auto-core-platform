import * as React from "react";
import { useMutationState } from "@tanstack/react-query";

import { documentBrandingKeys } from "@/api/document-branding";

/**
 * The footer can be replaced from another section than the branding form. The form only takes a server theme on
 * request, so it reloads once per successful replacement instead of running into a revision conflict.
 */
export function useReloadAfterFooterUpdate(
  legalEntityId: string,
  reload: () => unknown,
) {
  const replacements = useMutationState({
    filters: {
      mutationKey: documentBrandingKeys.footerUpdate(legalEntityId),
      status: "success",
    },
  }).length;
  const seen = React.useRef({ legalEntityId, replacements });
  React.useEffect(() => {
    const before = seen.current;
    seen.current = { legalEntityId, replacements };
    if (
      before.legalEntityId === legalEntityId &&
      replacements > before.replacements
    ) {
      void reload();
    }
  }, [legalEntityId, replacements, reload]);
}

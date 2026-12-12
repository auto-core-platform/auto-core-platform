import * as React from "react";

import { fetchWithAuth } from "@/api/client";

export function useLetterheadPreviewUrl(previewPath: string | null): string | null {
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setPreviewUrl(null);
    if (!previewPath) return () => undefined;

    void (async () => {
      try {
        const response = await fetchWithAuth(previewPath);
        if (!active || !response.ok) return;
        const blob = await response.blob();
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setPreviewUrl(objectUrl);
      } catch {
        if (active) setPreviewUrl(null);
      }
    })();

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [previewPath]);

  return previewUrl;
}

/** In-memory GCS for the e-invoice archive specs (AUT-4299, AUT-4298). */
type StoredObject = {
  body: Buffer;
  generation: string;
  metadata: Record<string, string>;
};

/** The parts of the GCS client that PdfStorage uses, including `ifGenerationMatch: 0`. */
export function createFakeGcs() {
  let generations = 0;
  const gcs = {
    objects: new Map<string, StoredObject>(),
    /** Called before a save or download of `key`; throwing simulates a lost or failed request. */
    fail: undefined as
      ((step: 'save' | 'download', key: string) => void) | undefined,

    put(key: string, body: Buffer, metadata: Record<string, string> = {}) {
      generations += 1;
      this.objects.set(key, {
        body,
        metadata,
        generation: String(generations),
      });
    },

    find(suffix: string): StoredObject | undefined {
      return [...this.objects].find(([key]) => key.endsWith(suffix))?.[1];
    },

    bucket() {
      return {
        file: (key: string, options?: { generation?: string }) => {
          const read = () => {
            const stored = gcs.objects.get(key);
            if (
              !stored ||
              (options?.generation && options.generation !== stored.generation)
            ) {
              throw Object.assign(new Error('not found'), { code: 404 });
            }
            return stored;
          };
          return {
            save: async (
              body: Buffer,
              params: { metadata: { metadata: Record<string, string> } },
            ) => {
              gcs.fail?.('save', key);
              if (gcs.objects.has(key)) {
                throw Object.assign(new Error('precondition'), { code: 412 });
              }
              gcs.put(key, body, params.metadata.metadata);
            },
            getMetadata: async () => {
              const stored = read();
              return [
                { generation: stored.generation, metadata: stored.metadata },
              ];
            },
            download: async () => {
              gcs.fail?.('download', key);
              return [read().body];
            },
          };
        },
      };
    },
  };
  return gcs;
}

const CACHED_FILES = 4;

/** What was read from a whole upload, remembered per key for the few files planned at the same time. */
export class ImportFileCache<T> {
  private readonly cache = new Map<string, Promise<T>>();

  load(key: string, read: () => Promise<T>): Promise<T> {
    const cached = this.cache.get(key);
    if (cached) return cached;
    const loading = read();
    this.cache.set(key, loading);
    loading.catch(() => this.cache.delete(key));
    if (this.cache.size > CACHED_FILES) {
      this.cache.delete(this.cache.keys().next().value as string);
    }
    return loading;
  }
}

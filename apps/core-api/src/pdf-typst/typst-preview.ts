/** PNG pages as `data:` URLs, the shape every on-screen preview returns. */
export function toPreviewPages(pages: Buffer[]): string[] {
  return pages.map(
    (page) => `data:image/png;base64,${page.toString('base64')}`,
  );
}

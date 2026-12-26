/**
 * The common shape of files that are uploaded in a manufacturer's portal: rows and a format
 * description go in, the bytes and the problems that stop the file come out.
 */
export interface ExportFileResult<Issue> {
  content: Buffer;
  /** Any issue means the file must not be handed out. */
  issues: Issue[];
}

export interface ExportFileFormatter<Row, Spec, Issue> {
  extension(spec: Spec): string;
  render(rows: readonly Row[], spec: Spec): ExportFileResult<Issue>;
}

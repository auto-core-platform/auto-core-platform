/**
 * INVALID_SNAPSHOT, TENANT_MISMATCH and COMPILE_FAILED are permanent for the same input.
 * TIMEOUT and UNAVAILABLE may succeed on retry. Messages never contain snapshot content.
 */
export type TypstRenderErrorCode =
  | 'INVALID_SNAPSHOT'
  | 'TENANT_MISMATCH'
  | 'COMPILE_FAILED'
  | 'TIMEOUT'
  | 'UNAVAILABLE';

export class TypstRenderError extends Error {
  constructor(
    readonly code: TypstRenderErrorCode,
    detail: string,
  ) {
    super(`${code}: ${detail}`);
    this.name = 'TypstRenderError';
  }
}

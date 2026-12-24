import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * INVALID_SNAPSHOT, TENANT_MISMATCH and COMPILE_FAILED are permanent for the same input: they
 * answer 422, so that workers drop the task. TIMEOUT and UNAVAILABLE may succeed on retry (500).
 * Messages never contain snapshot content, apart from the one character no font covers.
 */
export type TypstRenderErrorCode =
  | 'INVALID_SNAPSHOT'
  | 'TENANT_MISMATCH'
  | 'COMPILE_FAILED'
  | 'TIMEOUT'
  | 'UNAVAILABLE';

export const PDF_TEXT_UNSUPPORTED_CHARACTER_CODE =
  'PDF_TEXT_UNSUPPORTED_CHARACTER';
export const PDF_CONTENT_NOT_RENDERABLE_CODE = 'PDF_CONTENT_NOT_RENDERABLE';

const TRANSIENT: TypstRenderErrorCode[] = ['TIMEOUT', 'UNAVAILABLE'];

/** The character with its code point, so that an invisible one can be found too. */
function describeCharacter(character: string): string {
  const hex = (character.codePointAt(0) ?? 0).toString(16).toUpperCase();
  return `${character} (U+${hex.padStart(4, '0')})`;
}

function permanentResponse(unsupported: string | undefined) {
  if (unsupported === undefined) {
    return {
      code: PDF_CONTENT_NOT_RENDERABLE_CODE,
      message:
        'Aus diesen Angaben lässt sich kein PDF erstellen. Bitte wenden Sie sich an den Support.',
    };
  }
  const character = describeCharacter(unsupported);
  return {
    code: PDF_TEXT_UNSUPPORTED_CHARACTER_CODE,
    message: `Das PDF kann das Zeichen „${character}“ nicht darstellen. Bitte den Text anpassen.`,
    params: { character },
  };
}

export class TypstRenderError extends HttpException {
  readonly code: TypstRenderErrorCode;

  constructor(
    code: TypstRenderErrorCode,
    detail: string,
    unsupportedCharacter?: string,
  ) {
    const message = `${code}: ${detail}`;
    const transient = TRANSIENT.includes(code);
    super(
      transient ? message : permanentResponse(unsupportedCharacter),
      transient
        ? HttpStatus.INTERNAL_SERVER_ERROR
        : HttpStatus.UNPROCESSABLE_ENTITY,
    );
    this.code = code;
    this.message = message;
    this.name = 'TypstRenderError';
  }
}

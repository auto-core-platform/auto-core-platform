/** Wire code of a number outside its allowed range; the 400 body carries `min` and `max` for `{{min}}`/`{{max}}`. */
const VALUE_OUT_OF_RANGE_CODE = 'VALUE_OUT_OF_RANGE';

/** Validation-pipe context that turns a failed range check into a coded 400 (see `createGlobalValidationPipe`). */
export function rangeErrorContext(min: number, max: number) {
  return {
    summary: VALUE_OUT_OF_RANGE_CODE,
    code: VALUE_OUT_OF_RANGE_CODE,
    params: { min, max },
  };
}

import type { ClearedCustomFieldDto } from './dto/cleared-custom-field.dto.js';

/** AUT-4284: an answer names the cleared fields only when a change of owner cleared some. */
export function withClearedCustomFields<T extends object>(
  answer: T,
  cleared: ClearedCustomFieldDto[],
): T & { cleared_custom_fields?: ClearedCustomFieldDto[] } {
  return cleared.length > 0
    ? { ...answer, cleared_custom_fields: cleared }
    : answer;
}

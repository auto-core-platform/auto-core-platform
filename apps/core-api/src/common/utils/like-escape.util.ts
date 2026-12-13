/**
 * Escapes `\`, `%` and `_` so user input is matched literally. Prisma binds `contains`, `startsWith`
 * and `endsWith` values into LIKE/ILIKE as is, so unescaped `%` and `_` would act as wildcards (AUT-1800).
 */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

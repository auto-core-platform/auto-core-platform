import { z } from 'zod';

type McpRegisterToolInputSchema = z.ZodTypeAny | Record<string, z.ZodTypeAny>;

function unknownArgumentMessage(allowed: string[]) {
  return (issue: { code: string; keys?: string[] }): string | undefined =>
    issue.code === 'unrecognized_keys'
      ? `Unbekanntes Argument ${(issue.keys ?? []).map((key) => `'${key}'`).join(', ')}; erlaubt: ${allowed.join(', ') || '(keine)'}`
      : undefined;
}

/**
 * AUT-2646: the SDK turns a raw shape into a non-strict object that silently drops
 * unknown keys. Registering a strict object makes an unknown argument an error that
 * names the allowed arguments.
 */
export function toStrictMcpInputSchema(
  schema: McpRegisterToolInputSchema,
): z.ZodTypeAny {
  if (schema instanceof z.ZodObject) {
    const error = unknownArgumentMessage(Object.keys(schema.shape));
    return schema.clone({ ...schema.def, catchall: z.never(), error });
  }
  if (schema instanceof z.ZodType) {
    return schema;
  }
  return z.strictObject(schema, {
    error: unknownArgumentMessage(Object.keys(schema)),
  });
}

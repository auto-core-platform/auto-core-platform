export type AuditJsonPrimitive = string | number | boolean | null;

export type AuditJsonValue =
  AuditJsonPrimitive | AuditJsonValue[] | { [key: string]: AuditJsonValue };

export type AuditFieldDiff = {
  before: AuditJsonValue | undefined;
  after: AuditJsonValue | undefined;
  /** AUT-2665: set when the values were replaced by the redaction marker. */
  changed?: boolean;
  redacted?: boolean;
};

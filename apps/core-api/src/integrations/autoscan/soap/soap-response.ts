import { AUTOSCAN_NAMESPACE } from './soap-xml.js';

const XML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

export function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => XML_ESCAPES[char] ?? char);
}

const element = (name: string, value: string) =>
  `<${name}>${escapeXml(value)}</${name}>`;

const envelope = (body: string) =>
  `<?xml version="1.0" encoding="utf-8"?>` +
  `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">` +
  `<soap:Body>${body}</soap:Body></soap:Envelope>`;

/** `ResponseBase`: every field is mandatory by the contract rule, so all three are always written. */
export type ResponseBaseFields = {
  statusCode: string;
  message: string;
  displayMessage: string;
};

/** Extra fields of an operation result in contract order, already serialized with `serializeField`. */
export type ResultFields = readonly string[];

/** `<Op>Response` / `<Op>Result` with the `ResponseBase` fields first, then the operation's own fields. */
export function serializeResult(
  operation: string,
  base: ResponseBaseFields,
  extra: ResultFields = [],
): string {
  const fields =
    element('StatusCode', base.statusCode) +
    element('Message', base.message) +
    element('DisplayMessage', base.displayMessage) +
    extra.join('');
  return envelope(
    `<${operation}Response xmlns="${AUTOSCAN_NAMESPACE}">` +
      `<${operation}Result>${fields}</${operation}Result>` +
      `</${operation}Response>`,
  );
}

export const serializeField = element;

/** A complex element: `children` are already serialized fields, so nothing is escaped twice. */
export const serializeGroup = (name: string, children: readonly string[]) =>
  `<${name}>${children.join('')}</${name}>`;

export type HealthState = 'Healthy' | 'Degraded' | 'Unhealthy';

export type HealthFields = {
  status: HealthState;
  version: string;
  description: string;
  systemName: string;
  systemVersion: string;
};

/** `HealthResponse`: no `StatusCode`, it never reports a business error. */
export function serializeHealth(health: HealthFields): string {
  return envelope(
    `<GetHealthResponse xmlns="${AUTOSCAN_NAMESPACE}"><GetHealthResult>` +
      element('Status', health.status) +
      element('Version', health.version) +
      element('Description', health.description) +
      element('SystemName', health.systemName) +
      element('SystemVersion', health.systemVersion) +
      `</GetHealthResult></GetHealthResponse>`,
  );
}

/** SOAP 1.1 fault with a trace id only. Never a message from the exception, never a stack. */
export function serializeFault(traceId: string): string {
  return envelope(
    `<soap:Fault><faultcode>soap:Server</faultcode>` +
      element('faultstring', `Internal error. Trace id: ${traceId}`) +
      `<detail>${element('TraceId', traceId)}</detail></soap:Fault>`,
  );
}

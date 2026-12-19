/**
 * Protocol of the demo verification. Only whitelisted facts reach it: check id, ADR question, outcome type, autosign
 * numeric code, HTTP status and short value tokens. Never keys, user ids, URLs, signing links, bodies or PDF bytes.
 */
export type CheckResult = {
  id: string;
  question: string;
  /** `observed` for a real answer, `skipped` when a precondition is missing, `failed` for an unexpected failure. */
  state: 'observed' | 'skipped' | 'failed';
  facts: Record<string, string | number | boolean | null>;
};

const SHORT_TOKEN = /^[A-Za-z0-9_-]{1,16}$/;

/** A field value is shown only when it is a short token such as `true` or `Yes`; anything else is a placeholder. */
export function valueToken(value: string | null | undefined): string {
  if (value === null || value === undefined) {
    return '<none>';
  }
  if (value === '') {
    return '<empty>';
  }
  return SHORT_TOKEN.test(value) ? value : '<other>';
}

export function renderReport(
  results: CheckResult[],
  secrets: string[],
): string {
  const lines = ['# autosign demo verification (AUT-2737)', ''];
  for (const result of results) {
    lines.push(`## ${result.id} (${result.question}): ${result.state}`);
    for (const [key, value] of Object.entries(result.facts)) {
      lines.push(`- ${key}: ${value === null ? '<none>' : String(value)}`);
    }
    lines.push('');
  }
  let text = lines.join('\n');
  for (const secret of secrets.filter((entry) => entry.length > 0)) {
    text = text.split(secret).join('<redacted>');
  }
  return text.replace(/https?:\/\/\S+/g, '<url>');
}

/**
 * Warm p95 of the branding preview document against the 150 ms target of ADR-0055,
 * for both outputs: the preview pages (PNG) and the issued format (PDF/A-3b).
 * Run after `npm run build` and `node scripts/install-typst.mjs`:
 *
 *   node scripts/typst-preview-benchmark.mjs [runs]
 */
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { createDocumentBrandPreview } from '../dist/document-branding/document-branding-preview.js';
import { DEFAULT_DOCUMENT_BRAND_THEME } from '../dist/document-branding/theme-v1.js';
import { TypstRenderer } from '../dist/pdf-typst/typst-renderer.js';

const runs = Number(process.argv[2] ?? 100);
const logoPng = readFileSync(
  new URL(
    '../dist/document-branding/assets/demo-workshop-logo.png',
    import.meta.url,
  ),
);
const renderer = new TypstRenderer();

async function measure(sample, format) {
  const { document } = createDocumentBrandPreview(
    { ...DEFAULT_DOCUMENT_BRAND_THEME, headerBand: 'primary' },
    sample,
    'benchmark',
    logoPng,
  );
  const job = { tenantId: 'benchmark', ...document };
  const render = () =>
    format === 'png' ? renderer.renderPages(job) : renderer.render(job);
  await render();
  const durations = [];
  for (let run = 0; run < runs; run += 1) {
    const start = performance.now();
    await render();
    durations.push(performance.now() - start);
  }
  durations.sort((a, b) => a - b);
  const at = (share) =>
    durations[Math.ceil(share * durations.length) - 1].toFixed(0);
  console.log(
    `${sample} ${format}: p50 ${at(0.5)} ms, p95 ${at(0.95)} ms (${runs} warm runs, target 150 ms)`,
  );
}

for (const sample of ['AT_STANDARD', 'DE_STANDARD']) {
  for (const format of ['pdf', 'png']) await measure(sample, format);
}

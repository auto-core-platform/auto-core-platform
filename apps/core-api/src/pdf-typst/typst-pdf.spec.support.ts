import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { TypstBlock, TypstSnapshot } from './typst-document.types.js';

const appRoot = fileURLToPath(new URL('../..', import.meta.url));

/** Downloads the pinned binary (verified) once and builds the sandbox launcher. */
export function installTypst(): void {
  execFileSync(process.execPath, ['scripts/install-typst.mjs'], {
    cwd: appRoot,
    stdio: 'pipe',
  });
}

export const logoPng = readFileSync(
  fileURLToPath(
    new URL(
      '../document-branding/assets/demo-workshop-logo.png',
      import.meta.url,
    ),
  ),
);

/** Item rows of the sample invoice document. */
export function itemTable(descriptions: string[]): TypstBlock {
  return {
    type: 'table',
    columns: [
      { label: 'Beschreibung', width_mm: null, align: 'left' },
      { label: 'Menge', width_mm: 18, align: 'right' },
      { label: 'Gesamt', width_mm: 28, align: 'right' },
    ],
    rows: descriptions.map((description) => ({
      cells: [description, '1', '10,00'],
    })),
  };
}

export function buildSnapshot(
  overrides: Partial<TypstSnapshot> = {},
): TypstSnapshot {
  return {
    schema_version: 2,
    tenant_id: 'tenant-a',
    locale: 'de',
    title: 'RE-2026-0042',
    issued_on: '2026-04-07',
    footer: { label: 'Rechnung RE-2026-0042', page_numbers: true },
    watermark: null,
    blocks: [
      { type: 'title', text: 'Rechnung', aside: 'RE-2026-0042' },
      { type: 'text', text: 'Ada Lovelace\nKundenstraße 2\n1020 Wien' },
      itemTable(['Bremsenservice vorne']),
      { type: 'text', text: 'Zahlbar innerhalb von 14 Tagen.' },
    ],
    branding: {
      preset_id: 'standard-v1',
      font_id: 'acp-sans-v1',
      letterhead: true,
      tokens: {
        primary_color: '#1E3A5F',
        secondary_color: '#E5E7EB',
        header_band: 'primary',
        footer_band: 'secondary',
        header_text: 'AutoCore Demo GmbH',
        footer_text: 'AutoCore Demo GmbH · UID: ATU12345678',
      },
      logo: { sha256: createHash('sha256').update(logoPng).digest('hex') },
    },
    ...overrides,
  };
}

type Operators = { fnArray: number[]; argsArray: unknown[] };

/** Filled and outlined paths and the fill colour of every text run, in PDF points from the page bottom. */
function readFills({ fnArray, argsArray }: Operators) {
  const shapes: {
    fill: string;
    y: number;
    width: number;
    height: number;
  }[] = [];
  const outlines: { y: number; width: number; height: number }[] = [];
  const textFills = new Map<string, string>();
  const stack: { fill: string; y: number }[] = [];
  let state = { fill: '#000000', y: 0 };
  fnArray.forEach((fn, index) => {
    const args = argsArray[index] as unknown[];
    if (fn === OPS.save) stack.push({ ...state });
    else if (fn === OPS.restore) state = stack.pop() ?? state;
    else if (fn === OPS.transform) state.y = args[5] as number;
    else if (fn === OPS.setFillRGBColor) state.fill = args[0] as string;
    else if (fn === OPS.constructPath && args[0] === OPS.fill) {
      const [x0, y0, x1, y1] = args[2] as [number, number, number, number];
      shapes.push({
        fill: state.fill,
        y: state.y,
        width: x1 - x0,
        height: y1 - y0,
      });
    } else if (fn === OPS.constructPath && args[0] === OPS.stroke) {
      const [x0, y0, x1, y1] = args[2] as [number, number, number, number];
      outlines.push({ y: state.y, width: x1 - x0, height: y1 - y0 });
    } else if (fn === OPS.showText) {
      const glyphs = args[0] as ({ unicode?: string } | number)[];
      textFills.set(
        glyphs
          .map((glyph) => (typeof glyph === 'object' ? glyph.unicode : ''))
          .join(''),
        state.fill,
      );
    }
  });
  return { shapes, outlines, textFills };
}

/** Page texts, fills, painted image count and the fonts of every page. */
export async function inspectPdf(pdf: Buffer) {
  const task = getDocument({
    data: Uint8Array.from(pdf),
    useSystemFonts: false,
    disableFontFace: true,
    fontExtraProperties: true,
    verbosity: 0,
  });
  const document = await task.promise;
  try {
    const pages: ({ text: string; images: number } & ReturnType<
      typeof readFills
    >)[] = [];
    const fonts = new Map<string, boolean>();
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const operators = await page.getOperatorList();
      const content = await page.getTextContent();
      for (const item of content.items) {
        if (!('fontName' in item)) continue;
        const font = page.commonObjs.get(item.fontName) as {
          name: string;
          missingFile?: boolean;
          data?: Uint8Array;
        };
        fonts.set(font.name, !font.missingFile && !!font.data?.length);
      }
      pages.push({
        ...readFills(operators),
        text: content.items
          .map((item) => ('str' in item ? item.str : ''))
          .join(' ')
          .replace(/\s+/g, ' '),
        images: operators.fnArray.filter((fn) => fn === OPS.paintImageXObject)
          .length,
      });
    }
    return { pages, fonts };
  } finally {
    await task.destroy();
  }
}

/** The first page as raw RGBA pixels at a fixed 110 DPI, always by the same rasterizer. */
export async function rasterizeFirstPage(pdf: Buffer): Promise<Buffer> {
  const task = getDocument({
    data: Uint8Array.from(pdf),
    useSystemFonts: false,
    verbosity: 0,
  });
  const document = await task.promise;
  try {
    const page = await document.getPage(1);
    const viewport = page.getViewport({ scale: 110 / 72 });
    const canvas = createCanvas(
      Math.ceil(viewport.width),
      Math.ceil(viewport.height),
    );
    const context = canvas.getContext('2d');
    await page.render({
      canvas: null,
      canvasContext: context as unknown as CanvasRenderingContext2D,
      viewport,
    }).promise;
    return Buffer.from(
      context.getImageData(0, 0, canvas.width, canvas.height).data,
    );
  } finally {
    await task.destroy();
  }
}

/** Every text run with its page and baseline height in points; below 0 it is off the page. */
export async function textRuns(pdf: Buffer) {
  const task = getDocument({ data: Uint8Array.from(pdf), verbosity: 0 });
  const document = await task.promise;
  try {
    const runs: { page: number; text: string; y: number }[] = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      const content = await (await document.getPage(number)).getTextContent();
      for (const item of content.items) {
        if (!('str' in item)) continue;
        const y = item.transform[5] as number;
        runs.push({ page: number, text: item.str, y });
      }
    }
    return runs;
  } finally {
    await task.destroy();
  }
}

import type { ArgumentsHost } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { GlobalExceptionFilter } from '../common/filters/global-exception.filter.js';
import { TypstRenderError } from './typst-render.error.js';
import { assertPdfRenderableText } from './typst-snapshot.js';

/** What a client gets for `error` in production, where only client-safe codes pass. */
function answer(error: unknown) {
  const json = vi.fn();
  const response = {
    status: vi.fn(() => ({ json })),
    getHeader: () => undefined,
    setHeader: vi.fn(),
    headersSent: false,
  };
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({ headers: {}, params: {}, path: '/preview' }),
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    new GlobalExceptionFilter().catch(error, host);
  } finally {
    process.env.NODE_ENV = previous;
  }
  return json.mock.calls[0]?.[0];
}

const thrownBy = (run: () => unknown): unknown => {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('expected a throw');
};

describe('TypstRenderError over HTTP', () => {
  it.each([
    ['→', '→ (U+2192)'],
    ['☎', '☎ (U+260E)'],
    ['Ж', 'Ж (U+0416)'],
  ])('answers 422 and names the uncovered character %s', (input, named) => {
    const error = thrownBy(() => assertPdfRenderableText(`Tel ${input} 123`));

    expect(answer(error)).toMatchObject({
      statusCode: 422,
      code: 'PDF_TEXT_UNSUPPORTED_CHARACTER',
      params: { character: named },
    });
  });

  it('checks text against the bundled fonts before it is frozen', () => {
    expect(() =>
      assertPdfRenderableText(['Straße 1 – € „ok“', 'zwei\r\nZeilen']),
    ).not.toThrow();
    expect(() => assertPdfRenderableText({ note: 'weiter → hier' })).toThrow(
      'INVALID_SNAPSHOT',
    );
  });

  it.each(['COMPILE_FAILED', 'INVALID_SNAPSHOT'] as const)(
    'answers 422 with a generic code for %s',
    (code) => {
      expect(answer(new TypstRenderError(code, 'detail'))).toMatchObject({
        statusCode: 422,
        code: 'PDF_CONTENT_NOT_RENDERABLE',
      });
    },
  );

  it.each(['TIMEOUT', 'UNAVAILABLE'] as const)(
    'keeps %s a server error that may be retried',
    (code) => {
      expect(answer(new TypstRenderError(code, 'detail'))).toMatchObject({
        statusCode: 500,
      });
    },
  );
});

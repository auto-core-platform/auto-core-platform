import type { Test } from 'supertest';

/** Collects a binary response (a PDF) into `body` as a Buffer. */
export function asBinary(request: Test): Test {
  return request.buffer(true).parse((res, callback) => {
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => chunks.push(chunk));
    res.on('end', () => callback(null, Buffer.concat(chunks)));
  });
}

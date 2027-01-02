import { describe, expect, it } from 'vitest';
import { Readable } from 'node:stream';
import {
  CsvIncrementalParser,
  readCsvDataRowSliceFromStream,
} from './csv-incremental.parser.js';

describe('CsvIncrementalParser', () => {
  it.each([1, 1024])(
    'detects the delimiter after a multiline quoted header with %s-byte chunks',
    (chunkSize) => {
      const bytes = Buffer.from(
        '"Description ""quoted"",\ncontinued",ID\nSample,A-1\n',
      );
      const parser = new CsvIncrementalParser();
      const rows: string[][] = [];
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        rows.push(
          ...parser.feedChunk(bytes.subarray(offset, offset + chunkSize)),
        );
      }
      rows.push(...parser.finish());

      expect(parser.getDelimiter()).toBe(',');
      expect(parser.getHeaders()).toEqual([
        'Description "quoted",\ncontinued',
        'ID',
      ]);
      expect(rows).toEqual([['Sample', 'A-1']]);
    },
  );

  it('reads a middle slice without parsing the whole file into memory', async () => {
    const csv = 'a;b\n1;1\n2;2\n3;3\n4;4\n';
    const stream = Readable.from([
      Buffer.from(csv.slice(0, 4)),
      Buffer.from(csv.slice(4)),
    ]);
    const slice = await readCsvDataRowSliceFromStream(stream, 1, 2);
    expect(slice?.headers).toEqual(['a', 'b']);
    expect(slice?.rows).toEqual([
      ['2', '2'],
      ['3', '3'],
    ]);
  });

  it('counts rows when fed in chunks', () => {
    const parser = new CsvIncrementalParser();
    const header = parser.feedChunk(Buffer.from('h1;h2\n'));
    expect(header).toEqual([]);
    const rows = parser.feedChunk(Buffer.from('1;2\n3;4\n'));
    expect(rows).toEqual([
      ['1', '2'],
      ['3', '4'],
    ]);
  });

  it('returns exactly batchSize rows when the file has batchSize data rows', async () => {
    const batchSize = 3;
    const data = Array.from({ length: batchSize }, (_, i) => `${i + 1};x`).join(
      '\n',
    );
    const csv = `a;b\n${data}\n`;
    const stream = Readable.from([Buffer.from(csv)]);
    const slice = await readCsvDataRowSliceFromStream(stream, 0, batchSize);
    expect(slice?.rows).toHaveLength(batchSize);
    expect(slice?.rows.at(-1)).toEqual([String(batchSize), 'x']);
  });

  it('includes the last row when the file has batchSize plus one data rows', async () => {
    const batchSize = 3;
    const data = Array.from(
      { length: batchSize + 1 },
      (_, i) => `${i + 1};x`,
    ).join('\n');
    const csv = `a;b\n${data}\n`;
    const stream = Readable.from([Buffer.from(csv)]);
    const slice = await readCsvDataRowSliceFromStream(stream, 0, batchSize);
    expect(slice?.rows).toHaveLength(batchSize);
    const tail = await readCsvDataRowSliceFromStream(
      Readable.from([Buffer.from(csv)]),
      batchSize,
      1,
    );
    expect(tail?.rows).toEqual([[String(batchSize + 1), 'x']]);
  });
});

describe('CsvIncrementalParser unclosed quote', () => {
  const read = (csv: string, chunkSize: number) => {
    const bytes = Buffer.from(csv);
    const parser = new CsvIncrementalParser();
    const rows: string[][] = [];
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      rows.push(
        ...parser.feedChunk(bytes.subarray(offset, offset + chunkSize)),
      );
    }
    rows.push(...parser.finish());
    return rows;
  };

  it.each([1, 1024])(
    'refuses it with the line of the quote in %s-byte chunks',
    (chunkSize) => {
      expect(() =>
        read('id;name\r\n1;Jörg\r\n2;"Groß\r\n3;x\r\n', chunkSize),
      ).toThrow('Quote opened in line 3 is not closed');
    },
  );

  it('refuses one in the heading line', () => {
    expect(() => read('"id;name\n1;a\n', 1024)).toThrow('line 1');
  });

  it('keeps a line break inside a closed quoted cell', () => {
    expect(read('id;name\n1;"a\nb"\n', 1)).toEqual([['1', 'a\nb']]);
  });

  it('refuses it when a slice reaches the end of the file', async () => {
    await expect(
      readCsvDataRowSliceFromStream(
        Readable.from([Buffer.from('a;b\n1;"x\n2;y\n')]),
        0,
        10,
      ),
    ).rejects.toThrow('line 2');
  });
});

/** One page image: baseline or progressive RGB JPEG with its pixel size. */
export type PdfPageImage = { jpeg: Buffer; width: number; height: number };

const PAGE_WIDTH = 595; // A4 width in points

/**
 * Writes a PDF with one JPEG per page (A4 wide, height follows the picture).
 * The bytes depend on the images only, so the same photos give the same file.
 */
export function buildImagePdf(pages: PdfPageImage[]): Buffer {
  const chunks: Buffer[] = [
    Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1'),
  ];
  const offsets: number[] = [];
  let length = chunks[0].length;
  const push = (chunk: Buffer) => {
    chunks.push(chunk);
    length += chunk.length;
  };
  const object = (id: number, head: string, stream?: Buffer) => {
    offsets[id] = length;
    push(Buffer.from(`${id} 0 obj\n${head}\n`, 'latin1'));
    if (stream) {
      push(Buffer.from('stream\n', 'latin1'));
      push(stream);
      push(Buffer.from('\nendstream\n', 'latin1'));
    }
    push(Buffer.from('endobj\n', 'latin1'));
  };

  // 1 catalog, 2 page tree, then page, content and image per picture.
  const pageId = (index: number) => 3 + index * 3;
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(
    2,
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] >>`,
  );
  pages.forEach(({ jpeg, width, height }, index) => {
    const id = pageId(index);
    const pageHeight = Math.round((PAGE_WIDTH * height) / width);
    const content = Buffer.from(
      `q ${PAGE_WIDTH} 0 0 ${pageHeight} 0 0 cm /Im0 Do Q`,
      'latin1',
    );
    object(
      id,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${pageHeight}] /Contents ${id + 1} 0 R /Resources << /XObject << /Im0 ${id + 2} 0 R >> >> >>`,
    );
    object(id + 1, `<< /Length ${content.length} >>`, content);
    object(
      id + 2,
      `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`,
      jpeg,
    );
  });

  const xref = length;
  const size = offsets.length;
  const rows = offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
    .join('');
  push(
    Buffer.from(
      `xref\n0 ${size}\n0000000000 65535 f \n${rows}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
      'latin1',
    ),
  );
  return Buffer.concat(chunks);
}

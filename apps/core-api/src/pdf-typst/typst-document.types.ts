/**
 * The block model every ACP document is described with (ADR-0055). Builders turn domain
 * data into blocks; the versioned template only lays them out. Every string is literal text.
 */
export type TypstAlign = 'left' | 'center' | 'right';

export type TypstTextStyle = 'normal' | 'strong' | 'muted' | 'small' | 'mono';

export type TypstField = { label: string; value: string };

export type TypstTableColumn = {
  label: string;
  /** Fixed width; columns without one share the remaining width. */
  width_mm: number | null;
  align: TypstAlign;
  /** A `checkbox` column draws an empty box and ignores the cell text. */
  kind?: 'text' | 'checkbox';
};

export type TypstTableRow = {
  cells: string[];
  /** `group`: the first cell is a heading over all columns, for the rows until the next group. */
  style?: 'normal' | 'muted' | 'strong' | 'group';
};

export type TypstBlock =
  | { type: 'title'; text: string; aside?: string }
  | { type: 'section'; text: string }
  | { type: 'text'; text: string; style?: TypstTextStyle; align?: TypstAlign }
  | {
      type: 'fields';
      rows: TypstField[];
      align?: TypstAlign;
      label_width_mm?: number;
    }
  | { type: 'columns'; columns: TypstBlock[][]; widths?: number[] }
  | { type: 'table'; columns: TypstTableColumn[]; rows: TypstTableRow[] }
  | {
      type: 'totals';
      rows: (TypstField & { strong?: boolean })[];
    }
  | { type: 'box'; blocks: TypstBlock[] }
  | { type: 'keep'; blocks: TypstBlock[] }
  /** `bars` are `[x, width]` runs in modules out of `modules`; `value` is printed below. */
  | {
      type: 'barcode';
      value: string;
      bars: [number, number][];
      modules: number;
      width_mm: number;
      align?: TypstAlign;
    }
  | {
      type: 'image';
      name: string;
      width_mm: number;
      height_mm: number;
      align?: TypstAlign;
    }
  /** A signing field: optional captured signature above a line and its caption. */
  | { type: 'signature'; image: string | null; caption: string }
  | { type: 'checklist'; items: { label: string; checked: boolean }[] }
  | { type: 'gap'; mm: number }
  | { type: 'rule' }
  | { type: 'pagebreak' };

export type TypstBrandTokens = {
  primary_color: string;
  secondary_color: string;
  header_band: 'none' | 'primary' | 'secondary';
  footer_band: 'none' | 'primary' | 'secondary';
  header_text: string;
  footer_text: string;
};

export type TypstBranding = {
  preset_id: 'standard-v1';
  font_id: 'acp-sans-v1';
  /** Letterhead margins with logo, bands and decorative texts; otherwise plain margins. */
  letterhead: boolean;
  tokens: TypstBrandTokens;
  logo: { sha256: string } | null;
};

export type TypstSnapshot = {
  schema_version: 2;
  tenant_id: string;
  locale: 'de' | 'en';
  /** PDF metadata title, normally the document number. */
  title: string;
  issued_on: string;
  /** An 80 mm roll as long as its content (register receipts); A4 when absent. */
  page?: 'receipt-80';
  footer: { label: string; page_numbers: boolean };
  watermark: string | null;
  branding: TypstBranding;
  blocks: TypstBlock[];
};

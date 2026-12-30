/** The numbered clauses of the contract (AUT-3587). The German wording is authoritative. */
import { resolveMarginSchemeLegalNote } from '../../invoices/margin-scheme-legal-notes.js';
import type { TypstBlock } from '../../pdf-typst/typst-document.js';
import type { KaufvertragContract } from './kaufvertrag-contract.js';
import { formatDeDay, formatDeEuro } from './kaufvertrag-pdf.content.js';
import type { KaufvertragSnapshot } from './kaufvertrag-snapshot.js';

export type KaufvertragClause = { title: string; blocks: TypstBlock[] };

const BLANK = '____________________';

/** Follows the note the invoice prints too (`resolveMarginSchemeLegalNote`). */
const VAT_NOT_SHOWN = 'Die Umsatzsteuer wird nicht gesondert ausgewiesen.';

const text = (value: string): TypstBlock => ({ type: 'text', text: value });

const fields = (rows: [string, string][]): TypstBlock => ({
  type: 'fields',
  rows: rows.map(([label, value]) => ({ label, value })),
  label_width_mm: 55,
});

const signature = (caption: string): TypstBlock => ({
  type: 'signature',
  image: null,
  caption,
});

function day(value: string | null): string {
  return value ? formatDeDay(value) : BLANK;
}

/** A loan above the old car's value is owed on top and is not part of the invoice. */
function loanExcess(tradeIn: KaufvertragContract['trade_in']): TypstBlock[] {
  const owed = tradeIn?.payoff?.owed_extra;
  return owed
    ? [
        text(
          `Der Kredit übersteigt den Wert des Altfahrzeugs. Diese Differenz von ${formatDeEuro(owed)} schuldet der Käufer zusätzlich zum Restbetrag.`,
        ),
      ]
    : [];
}

/** A tax-free case has no VAT row; the margin scheme shows no tax figures at all. */
function vatRows(vat: KaufvertragContract['vat']): [string, string][] {
  if (!vat) return [];
  const rows: [string, string][] = [['Nettobetrag', formatDeEuro(vat.net)]];
  if (!vat.tax_free_note) {
    rows.push([`Umsatzsteuer ${vat.rate} %`, formatDeEuro(vat.tax)]);
  }
  if (vat.rounding) rows.push(['Rundung', formatDeEuro(vat.rounding)]);
  return rows;
}

/** Why no VAT is stated, in the words the invoice prints. */
function taxNote({ vat, country }: KaufvertragContract): TypstBlock[] {
  if (!vat) {
    return [text(`${resolveMarginSchemeLegalNote(country)} ${VAT_NOT_SHOWN}`)];
  }
  return vat.tax_free_note ? [text(vat.tax_free_note)] : [];
}

function priceClause(snapshot: KaufvertragSnapshot): KaufvertragClause {
  const { contract, sale } = snapshot;
  const rows: [string, string][] = [
    ['Kaufpreis (brutto)', formatDeEuro(sale.sale_price_eur)],
  ];
  rows.push(...vatRows(contract.vat));
  if (contract.trade_in) {
    rows.push([
      'Anrechnung Altfahrzeug',
      `− ${formatDeEuro(contract.trade_in.value)}`,
    ]);
    const { payoff } = contract.trade_in;
    if (payoff) {
      rows.push([
        'davon Ablöse an die Bank',
        payoff.bank_part
          ? `+ ${formatDeEuro(payoff.bank_part)}`
          : 'noch nicht bekannt',
      ]);
    }
  }
  if (contract.deposit) {
    const paidOn = contract.deposit.paid_on;
    rows.push([
      paidOn ? `Anzahlung vom ${formatDeDay(paidOn)}` : 'Bezahlte Anzahlung',
      `− ${formatDeEuro(contract.deposit.amount)}`,
    ]);
  }
  rows.push(
    [
      'Restbetrag',
      contract.amount_due ? formatDeEuro(contract.amount_due) : BLANK,
    ],
    ['Zahlungsart', contract.payment_method ?? BLANK],
  );
  return {
    title: 'Preis und Zahlung',
    blocks: [
      fields(rows),
      ...loanExcess(contract.trade_in),
      ...taxNote(contract),
      text(
        `Der Restbetrag ist zahlbar bei Übergabe, außer hier steht etwas anderes: ${contract.payment_terms ?? BLANK}`,
      ),
    ],
  };
}

function handoverClause(snapshot: KaufvertragSnapshot): KaufvertragClause {
  const { contract, sale } = snapshot;
  return {
    title: 'Übergabe und Eigentum',
    blocks: [
      text(
        `Übergabe am ${formatDeDay(sale.handed_over_at)} in ${contract.handover_city ?? BLANK}. Das Fahrzeug bleibt bis zur vollständigen Zahlung Eigentum des Verkäufers.`,
      ),
    ],
  };
}

function loanStatement(
  tradeIn: NonNullable<KaufvertragContract['trade_in']>,
): string {
  if (tradeIn.loan_open === false) {
    return 'Es ist nicht finanziert oder verpfändet.';
  }
  if (tradeIn.loan_open) {
    const amount = tradeIn.loan_amount
      ? formatDeEuro(tradeIn.loan_amount)
      : BLANK;
    return `Offener Kredit bei ${tradeIn.loan_bank ?? BLANK} über ${amount}.`;
  }
  return `Finanzierung oder Verpfändung: ${BLANK}`;
}

function tradeInClause(
  tradeIn: NonNullable<KaufvertragContract['trade_in']>,
): KaufvertragClause {
  const known = [tradeIn.known_accidents, tradeIn.known_defects]
    .filter(Boolean)
    .join('; ');
  return {
    title: 'Altfahrzeug',
    blocks: [
      text('Der Käufer übergibt:'),
      fields([
        ['Marke / Modell', `${tradeIn.make} ${tradeIn.model}`],
        ['Fahrgestellnummer (FIN)', tradeIn.vin ?? BLANK],
        ['Kennzeichen', tradeIn.plate ?? '–'],
        [
          'Kilometerstand',
          tradeIn.mileage !== null
            ? `${tradeIn.mileage.toLocaleString('de-DE')} km`
            : BLANK,
        ],
        ['Vereinbarter Wert', formatDeEuro(tradeIn.value)],
      ]),
      text(
        `Der Wert wird auf den Kaufpreis angerechnet. Der Käufer erklärt nach bestem Wissen: Das Altfahrzeug gehört ihm. ${loanStatement(tradeIn)}`,
      ),
      text(`Ihm bekannte Unfälle und Mängel: ${known || BLANK}`),
    ],
  };
}

function defectsClause(snapshot: KaufvertragSnapshot): KaufvertragClause {
  const { contract, warranty } = snapshot;
  const blocks: TypstBlock[] = [
    text(
      'Das Fahrzeug weicht in diesen Punkten von dem ab, was man bei einem vergleichbaren Fahrzeug erwarten kann:',
    ),
    text(contract.known_defects ?? 'keine bekannt'),
  ];
  // Towards a consumer the defects only count with their own consent and signature.
  if (contract.known_defects && warranty.buyer_is_consumer) {
    blocks.push(
      text(
        '[  ]  Ich wurde vor dem Kauf auf jeden dieser Punkte eigens hingewiesen und stimme ihnen ausdrücklich zu.',
      ),
      signature('Gesonderte Unterschrift Käufer (bekannte Mängel)'),
    );
  }
  return { title: 'Bekannte Mängel und Abweichungen', blocks };
}

function shorteningBlocks(snapshot: KaufvertragSnapshot): TypstBlock[] {
  const { contract, warranty } = snapshot;
  if (warranty.regime !== 'CONSUMER_SHORTENED') return [];
  const wording =
    contract.country === 'DE'
      ? [
          'Der Käufer wurde vor Vertragsschluss eigens darauf hingewiesen, dass die Verjährungsfrist für Sachmängel dieses gebrauchten Fahrzeugs auf ein Jahr ab Übergabe verkürzt wird. Das wird hiermit ausdrücklich und gesondert vereinbart. Ausgenommen sind Schadensersatzansprüche, arglistig verschwiegene Mängel und Garantien.',
        ]
      : [
          `Verkäufer und Käufer haben einzeln ausgehandelt, dass die Frist ein Jahr ab Übergabe beträgt, also bis ${day(warranty.base_ends_on)}. Seit der ersten Zulassung ist mehr als ein Jahr vergangen.`,
          `Anlass oder Gegenleistung: ${contract.shortening_reason ?? BLANK}`,
        ];
  return [
    ...wording.map(text),
    signature('Gesonderte Unterschrift Käufer (Verkürzung auf ein Jahr)'),
  ];
}

function consumerWarrantyClause(
  snapshot: KaufvertragSnapshot,
): KaufvertragClause {
  const { contract } = snapshot;
  if (contract.country === 'DE') {
    return {
      title: 'Sachmängel',
      blocks: [
        text(
          'Es gelten die gesetzlichen Rechte. Ansprüche verjähren in zwei Jahren ab Übergabe.',
        ),
        ...shorteningBlocks(snapshot),
      ],
    };
  }
  const extension = contract.improvement_extends
    ? ' Wird ein Mangel verbessert, verlängert sich die Frist einmal um ein Jahr.'
    : '';
  return {
    title: 'Gewährleistung',
    blocks: [
      text(
        `Es gilt die gesetzliche Gewährleistung. Die Basisfrist beträgt zwei Jahre ab Übergabe, Basisfrist bis ${day(contract.statutory_ends_on)}. Zeigt sich ein Mangel innerhalb eines Jahres ab Übergabe, wird vermutet, dass er schon bei der Übergabe vorhanden war, außer das passt nicht zur Art des Fahrzeugs oder des Mangels.${extension}`,
      ),
      ...shorteningBlocks(snapshot),
    ],
  };
}

/** Defects and warranty; an agreed exclusion towards a business replaces both. */
function warrantyClauses(snapshot: KaufvertragSnapshot): KaufvertragClause[] {
  const { contract, warranty } = snapshot;
  if (warranty.regime !== 'B2B_PER_CONTRACT') {
    return [defectsClause(snapshot), consumerWarrantyClause(snapshot)];
  }
  if (!contract.warranty_excluded) {
    return [
      defectsClause(snapshot),
      {
        title: 'Gewährleistung',
        blocks: [text('Es gilt die gesetzliche Gewährleistung.')],
      },
    ];
  }
  return [
    {
      title: 'Gewährleistung',
      blocks: [
        text(
          'Der Käufer kauft für sein Unternehmen. Das Fahrzeug wird im besichtigten Zustand verkauft.',
        ),
        text(`Bekannte Mängel: ${contract.known_defects ?? 'keine bekannt'}`),
        text(
          'Die Gewährleistung ist ausgeschlossen, ausgenommen ausdrücklich zugesagte Eigenschaften und arglistig verschwiegene Mängel. Die Haftung für Personenschäden sowie für Vorsatz und grobe Fahrlässigkeit bleibt bestehen.',
        ),
      ],
    },
  ];
}

function guaranteeClause(
  snapshot: KaufvertragSnapshot,
): KaufvertragClause | null {
  const { garantie, seller } = snapshot;
  if (!garantie) return null;
  return {
    title: 'Freiwillige Garantie',
    blocks: [
      text(
        `Zusätzlich und freiwillig: Garantiegeber ${seller.name}, Dauer: ${garantie.duration_months} Monate ab Übergabe.`,
      ),
      ...(garantie.terms ? [text(garantie.terms)] : []),
      text('Die gesetzliche Gewährleistung wird dadurch nicht eingeschränkt.'),
    ],
  };
}

function otherClause(snapshot: KaufvertragSnapshot): KaufvertragClause {
  const { contract } = snapshot;
  const law = contract.country === 'DE' ? 'deutsches' : 'österreichisches';
  return {
    title: 'Sonstiges',
    blocks: [
      text(
        `Mündliche Zusagen, die dem Käufer wichtig sind: ${contract.oral_promises ?? BLANK}`,
      ),
      text(
        `Es gilt ${law} Recht. Zwingende Rechte des Käufers bleiben unberührt.`,
      ),
      text(`Datenschutz: ${BLANK}`),
      text(`Ort, Datum: ${BLANK}`),
    ],
  };
}

/** Every clause after the vehicle, in print order. */
export function kaufvertragClauses(
  snapshot: KaufvertragSnapshot,
): KaufvertragClause[] {
  const { trade_in: tradeIn } = snapshot.contract;
  return [
    priceClause(snapshot),
    handoverClause(snapshot),
    ...(tradeIn ? [tradeInClause(tradeIn)] : []),
    ...warrantyClauses(snapshot),
    ...[guaranteeClause(snapshot)].filter((clause) => clause !== null),
    otherClause(snapshot),
  ];
}

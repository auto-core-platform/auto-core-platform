/** AUT-4555: how the NoVA amount of a line was made, printed below the line. */
export type NovaDetails =
  | {
      source: 'CALCULATOR';
      rate: number;
      co2: number;
      malus: string;
      deduction: string;
    }
  | { source: 'MANUAL'; source_text: string };

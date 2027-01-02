export type PortionDetails = {
  unit_price_cents: number;
  weight_value: number | null;
  weight_unit: 'g' | 'kg' | null;
  manual_price: number;
  // The weighed piece picked from stock, if any (see stock-pieces.js).
  piece_id?: number | null;
};
export function isPortionPriced(item: { pricing_mode?: string; price_cents?: number }): boolean;
export function weightRate(item: { pricing_mode?: string; price_cents?: number }): number | null;
export function ratePrice(rate: number, weightValue: number, weightUnit: string | null): number;
export function portionDetails(
  item: { pricing_mode?: string; price_cents?: number },
  input: { manualPrice?: boolean; unitPriceCents?: number; weightValue?: number | null; weightUnit?: string | null },
  previous?: Partial<PortionDetails> | null
): PortionDetails;
export function portionLabel(line: { name?: string; weight_value?: number | null; weight_unit?: string | null }): string;
export function portionGrams(value: number, unit: string | null): number;
export function unusualWeight(grams: number): boolean;

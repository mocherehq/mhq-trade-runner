// Last-digit maths for Deriv digit contracts. Pure functions: no network.

// The last digit of a price, written with the market's own decimals
// (Deriv's `pip_size` is the number of decimals).
export function lastDigit(quote: number | string, decimals: number): number {
  const n = Number(quote);
  if (!Number.isFinite(n)) return NaN;
  const text = n.toFixed(Math.max(0, Math.min(decimals, 8)));
  return Number(text[text.length - 1]);
}

export type DigitStats = {
  total: number;
  counts: number[]; // 10 counts, digit 0..9
  pct: number[]; // 10 percentages, 0..100
  green: number; // most common digit (the "green circle")
  red: number; // least common digit
};

export function digitStats(digits: readonly number[]): DigitStats {
  const counts = Array<number>(10).fill(0);
  for (const d of digits) if (d >= 0 && d <= 9) counts[d] += 1;
  const total = counts.reduce((a, b) => a + b, 0);
  const pct = counts.map((c) => (total ? (c / total) * 100 : 0));
  let green = 0;
  let red = 0;
  for (let i = 1; i < 10; i += 1) {
    if (counts[i] > counts[green]) green = i;
    if (counts[i] < counts[red]) red = i;
  }
  return { total, counts, pct, green, red };
}

// Share of recent digits strictly above / below a digit. "Over 1" wins on
// 2-9, so its indicator is the share of 2-9.
export const shareOver = (s: DigitStats, n: number) =>
  s.pct.reduce((sum, p, d) => (d > n ? sum + p : sum), 0);
export const shareUnder = (s: DigitStats, n: number) =>
  s.pct.reduce((sum, p, d) => (d < n ? sum + p : sum), 0);

// What a digit contract needs to win, for the on-screen explanation.
// With even digits: the plain chance of winning.
export function winChance(type: string, barrier?: number): number {
  switch (type) {
    case "DIGITOVER": return (9 - (barrier ?? 0)) * 10;
    case "DIGITUNDER": return (barrier ?? 0) * 10;
    case "DIGITEVEN":
    case "DIGITODD": return 50;
    case "DIGITMATCH": return 10;
    case "DIGITDIFF": return 90;
    default: return NaN;
  }
}

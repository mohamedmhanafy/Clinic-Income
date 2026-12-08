/**
 * Monetary values on D1.
 *
 * SQLite has no exact decimal type, so money is stored as INTEGER piastres (1/100 of the
 * currency unit). Integer arithmetic is exact up to 2^53, which at 100 piastres per unit
 * is ~90 trillion - far beyond any clinic ledger.
 *
 * Across the API boundary money stays exactly what the Postgres stack returns: a decimal
 * string with two places ("1500.00"). Conversion happens only here, by string parsing,
 * never via floating point.
 */

export type Money = string;
export type Piastres = number;

const MONEY_PATTERN = /^(\d+)(?:\.(\d{1,2}))?$/;

/** "150", "150.5", "150.50" -> 15050. Rejects anything that is not a plain non-negative amount. */
export function toPiastres(value: string | number): Piastres {
  const text = typeof value === 'number' ? value.toFixed(2) : value.trim();
  const match = MONEY_PATTERN.exec(text);
  if (!match) throw new Error(`Not a valid money amount: ${String(value)}`);
  const units = Number(match[1]);
  const fraction = Number((match[2] ?? '').padEnd(2, '0'));
  const result = units * 100 + fraction;
  if (!Number.isSafeInteger(result)) throw new Error(`Money amount out of range: ${text}`);
  return result;
}

/** 15050 -> "150.50". */
export function toMoney(piastres: Piastres | null | undefined): Money {
  if (piastres === null || piastres === undefined) return '0.00';
  if (!Number.isSafeInteger(piastres)) throw new Error(`Not an integer piastre amount: ${piastres}`);
  const sign = piastres < 0 ? '-' : '';
  const abs = Math.abs(piastres);
  const units = Math.trunc(abs / 100);
  const fraction = String(abs % 100).padStart(2, '0');
  return `${sign}${units}.${fraction}`;
}

/** quantity x fee, the single place the line-total formula is expressed in code. */
export function lineTotal(quantity: number, unitFee: Piastres): Piastres {
  return quantity * unitFee;
}

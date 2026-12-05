import type { Account } from '../shared/ledger';
export * from '../shared/ledger';

export const sum = <T,>(values: T[], select: (value: T) => string | bigint) =>
  values.reduce((total, item) => total + BigInt(select(item)), 0n);
export const abs = (amount: bigint) => amount < 0n ? -amount : amount;

export function money(amount: string | bigint, currency: string, showCents = false) {
  const value = BigInt(amount);
  const absolute = abs(value);
  const whole = new Intl.NumberFormat('en-GB').format(absolute / 100n);
  const fraction = absolute % 100n;
  return (value < 0n ? '−' : '') + currency + ' ' + whole +
    (fraction || showCents ? '.' + String(fraction).padStart(2, '0') : '');
}

export function decimal(amount: string | bigint) {
  const value = BigInt(amount);
  const absolute = abs(value);
  return (value < 0n ? '-' : '') + absolute / 100n + '.' + String(absolute % 100n).padStart(2, '0');
}

export function dateLabel(value: string, options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' }) {
  return new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(new Date(value + 'T12:00:00Z'));
}

export function initialDate() {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}

export function balanceFor(account: Account, value = account.balance) {
  return (['liability', 'equity', 'income'].includes(account.category) ? -1n : 1n) * BigInt(value);
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch('/api' + path, {
    ...options,
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
  });
  if (response.status === 204) return undefined as T;
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'The request failed.');
  return result as T;
}

export function csv(filename: string, rows: (string | number)[][]) {
  const encode = (value: string | number) => {
    const string = String(value);
    const potentiallyExecutable = typeof value === 'string' && /^[\s\u0000-\u001f]*[=+@-]/.test(string) && !/^-?\d+(\.\d+)?$/.test(string);
    return '"' + (potentiallyExecutable ? "'" : '') + string.replaceAll('"', '""') + '"';
  };
  const url = URL.createObjectURL(new Blob(['\uFEFF', rows.map(row => row.map(encode).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

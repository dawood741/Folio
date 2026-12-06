export const labels = {
  cash_sale: 'Cash sale',
  credit_sale: 'Credit sale',
  expense: 'Expense',
  bill: 'Supplier bill',
  receipt: 'Customer receipt',
  payment: 'Supplier payment',
  transfer: 'Transfer',
  opening: 'Opening balance',
  reversal: 'Reversal',
};

export type Kind = keyof typeof labels;
export type Category = 'asset' | 'liability' | 'equity' | 'income' | 'expense';
export type Account = { id: number; code: string; name: string; category: Category; role: string | null; liquid: boolean; balance: string; movement: string };
export type Contact = { id: number; name: string; kind: 'customer' | 'supplier'; email: string | null };
export type Document = { id: number; contactId: number; contact: string; kind: Contact['kind']; description: string; reference: string | null; date: string; dueDate: string; total: string; outstanding: string };
export type Entry = {
  id: number; date: string; amount: string; kind: Kind; description: string; reference: string | null; contactId: number | null;
  contact: string | null; reversalOf: number | null; reversedBy: number | null; reversedOn: string | null; actor: string;
  lines: { accountId: number; account: string; amount: string }[];
};
export type Workspace = {
  business: { name: string; currency: string }; today: string; from: string; asOf: string; accounts: Account[];
  contacts: Contact[]; documents: Document[]; entries: Entry[]; trend: { month: string; inflow: string; outflow: string }[];
};
export type User = { actor: string; isDemo: boolean; isAdmin: boolean; mustChangePassword: boolean };
export const companyCurrencies = ['PKR', 'USD', 'EUR', 'GBP', 'AED'] as const;
export type AdminCompany = { id: number; name: string; currency: typeof companyCurrencies[number] };
export type AdminUser = { id: string; email: string; companyId: number; active: boolean; isAdmin: boolean; mustChangePassword: boolean };

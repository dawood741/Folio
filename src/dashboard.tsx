import {
  ArrowDownLeft, ArrowRight, ArrowUpRight, Building2, CalendarDays, CircleDollarSign,
  HandCoins, Wallet, Waves,
} from 'lucide-react';
import { useState } from 'react';
import { abs, dateLabel, money, sum, type Entry, type Workspace } from './model';
import { EntryTable } from './ui';

function compact(value: number) {
  if (!value) return '0';
  return new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 1 }).format(value / 100);
}

function CashChart({ trend, currency }: { trend: Workspace['trend']; currency: string }) {
  const [active, setActive] = useState<number | null>(null);
  const maximum = Math.max(...trend.flatMap(month => [Number(month.inflow), Number(month.outflow)]), 1);
  const minimum = Math.min(...trend.flatMap(month => [Number(month.inflow), Number(month.outflow)]), 0);
  const magnitude = 10 ** Math.floor(Math.log10((maximum - minimum) / 4));
  const step = Math.max(1, Math.ceil((maximum - minimum) / (4 * magnitude)) * magnitude);
  const low = Math.floor(minimum / step) * step;
  const high = Math.ceil(maximum / step) * step;
  const height = high - low;
  const baseline = -low / height * 100;
  const ticks = Array.from({ length: Math.round(height / step) + 1 }, (_, index) => high - index * step);

  return <section className="panel chart-panel" aria-labelledby="cash-flow-title">
    <div className="panel-heading"><div><h2 id="cash-flow-title">Cash flow</h2><p>Cash receipts and payments</p></div>
      <span className="quiet-tag"><CalendarDays size={14} /> 6 months</span>
    </div>
    <div className="chart-legend"><span><i /> Money in</span><span><i /> Money out</span></div>
    <div className="chart-content">
      <div className="chart-axis" aria-hidden="true">{ticks.map(value => <span key={value}>{compact(value)}</span>)}</div>
      <div className="chart-right">
        <div className="chart-bars">
          <div className="chart-grid" aria-hidden="true">{ticks.map(value => <i key={value} />)}</div>
          {trend.map((point, index) => {
            const month = dateLabel(point.month, { month: 'long' });
            return <button className="bar-group" key={point.month} aria-label={month + ': money in ' + money(point.inflow, currency) + ', money out ' + money(point.outflow, currency)}
              onMouseEnter={() => setActive(index)} onMouseLeave={() => setActive(null)}
              onFocus={() => setActive(index)} onBlur={() => setActive(null)} onClick={() => setActive(active === index ? null : index)}>
              <span className="bar-pair" aria-hidden="true">
                {[point.inflow, point.outflow].map((value, series) => <i key={series}
                  style={{ height: Math.abs(Number(value)) / height * 100 + '%', bottom: (Number(value) > 0 ? baseline : baseline + Number(value) / height * 100) + '%' }} />)}
              </span>
              {active === index && <span className="chart-tooltip"><strong>{month}</strong><span>In&nbsp; {money(point.inflow, currency)}</span><span>Out&nbsp; {money(point.outflow, currency)}</span></span>}
            </button>;
          })}
        </div>
        <div className="chart-months" aria-hidden="true">{trend.map(point => <span key={point.month}>{dateLabel(point.month, { month: 'short' })}</span>)}</div>
      </div>
    </div>
  </section>;
}

export function Dashboard({ ws, onOpen }: { ws: Workspace; onOpen: (entry: Entry) => void }) {
  const currency = ws.business.currency;
  const liquid = ws.accounts.filter(account => account.liquid);
  const available = sum(liquid, account => account.balance);
  const open = ws.documents.filter(document => BigInt(document.outstanding) > 0n);
  const invoices = open.filter(document => document.kind === 'customer');
  const bills = open.filter(document => document.kind === 'supplier');
  const recent = ws.trend.at(-1);
  const movement = recent ? BigInt(recent.inflow) - BigInt(recent.outflow) : 0n;
  const stats = [
    { label: 'Cash & bank', value: available, icon: Wallet, color: 'violet', note: 'Across ' + liquid.length + ' accounts' },
    { label: 'To collect', value: sum(invoices, doc => doc.outstanding), icon: ArrowDownLeft, color: 'aqua', note: invoices.length + (invoices.length === 1 ? ' open invoice' : ' open invoices') },
    { label: 'To pay', value: sum(bills, doc => doc.outstanding), icon: HandCoins, color: 'peach', note: bills.length + (bills.length === 1 ? ' open bill' : ' open bills') },
    { label: 'Net cash flow', value: movement, icon: Waves, color: 'rose', note: 'This month' },
  ];
  return <>
    <div className="stat-grid">{stats.map(stat => <article className={'panel stat stat-' + stat.color} key={stat.label}>
      <span className="stat-icon"><stat.icon size={19} strokeWidth={2} /></span>
      <div><div className="stat-label">{stat.label}</div><div className="stat-value">{money(stat.value, currency)}</div></div>
      <span className="stat-context">{stat.note}</span>
    </article>)}</div>
    <div className="dashboard-panels">
      <CashChart trend={ws.trend} currency={currency} />
      <section className="panel accounts-panel">
        <div className="panel-heading"><div><h2>Cash position</h2><p>Balances across your liquid accounts</p></div><span className="section-icon"><CircleDollarSign size={20} /></span></div>
        <div className="balance-feature"><div><span>Total cash &amp; bank</span><strong>{money(available, currency)}</strong></div><span className="balance-icon"><Wallet size={21} /></span></div>
        <div className="balance-list">{liquid.slice(0, 3).map(account => <div className="balance-line" key={account.id}>
          <span className="soft-icon">{account.role === 'cash' ? <Wallet size={16} /> : <Building2 size={16} />}</span>
          <span>{account.name}</span><strong className={BigInt(account.balance) < 0n ? 'negative' : ''}>{money(account.balance, currency)}</strong>
        </div>)}</div>
        <a className="panel-link" href="#accounts">View accounts <ArrowRight size={15} /></a>
      </section>
    </div>
    <section className="panel activity-panel">
      <div className="panel-heading"><div><h2>Recent activity</h2><p>Latest posted transactions</p></div><a className="button secondary-button compact-button" href="#transactions">All transactions <ArrowUpRight size={15} /></a></div>
      <EntryTable entries={ws.entries.slice(0, 6)} currency={currency} onOpen={onOpen} />
    </section>
  </>;
}

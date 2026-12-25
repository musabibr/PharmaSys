import { useTranslation } from 'react-i18next';
import type { PaymentMethod, Profit } from '@/api/types';
import { formatAmount } from '@/lib/utils';
import { share } from './profit';
import { FigureRow, GridTable, ReportPage, Statement, barOf, printReport, type Grid, type Translate } from './report-parts';

const methodName = (method: PaymentMethod | null, t: Translate): string =>
  (method === 'bank_transfer' ? t('Bank transfer') : method === 'mixed' ? t('Cash and bank together') : t('Cash'));

type Money = NonNullable<Profit['money']>;
const movedIn = ({ sales, returns, expenses, suppliers, exchanges }: Money, of: 'cash' | 'bank') => sales[of] + returns[of] + expenses[of] + suppliers[of] + exchanges[of];

function moneyGrid(money: Money, t: Translate): Grid {
  const rows = [
    [t('Sales'), money.sales], [t('Given back to customers'), money.returns], [t('Expenses'), money.expenses],
    [t('Paid to suppliers'), money.suppliers], [t('Exchanged between cash and bank'), money.exchanges],
  ] as const;
  const [cash, bank] = [movedIn(money, 'cash'), movedIn(money, 'bank')];
  return {
    heads: [t('What for'), t('Cash'), t('Bank'), t('Together')],
    rows: rows.map(([name, moved]) => [name, formatAmount(moved.cash), formatAmount(moved.bank), formatAmount(moved.cash + moved.bank)]),
    sum: [t('More or less than before'), formatAmount(cash), formatAmount(bank), formatAmount(cash + bank)],
  };
}

function salesGrid(profit: Profit, t: Translate): Grid {
  const { cash, bank } = profit.money!.sales;
  return {
    heads: [t('Sales'), t('Amount')],
    rows: [[t('Cash sales'), formatAmount(cash)], [t('Bank sales'), formatAmount(bank)], [t('Total sales'), formatAmount(cash + bank)], [t('Returns'), formatAmount(0 - profit.returned)]],
    sum: [t('Net sales'), formatAmount(profit.sales)],
  };
}

function paymentsGrid(payments: NonNullable<Profit['payments']>, t: Translate): Grid {
  const all = payments.reduce((sum, { amount }) => sum + amount, 0);
  return {
    heads: [t('How customers paid'), t('Receipts'), t('Amount'), t('Share')],
    rows: payments.map(({ payment_method, count, amount }) => [methodName(payment_method, t), count, formatAmount(amount), share(amount, all)]),
    bars: payments.map(({ amount }) => barOf(amount, all)),
  };
}

function figures(money: Money, t: Translate) {
  const both = (key: keyof Money) => money[key].cash + money[key].bank;
  return [
    { label: t('Money in'), amount: both('sales'), note: t('Sales') },
    { label: t('Money out'), amount: both('returns') + both('expenses') + both('suppliers'), note: t('Returns, expenses, suppliers') },
    { label: t('Cash'), amount: movedIn(money, 'cash'), note: t('More or less than before'), isLeft: true },
    { label: t('Bank'), amount: movedIn(money, 'bank'), note: t('More or less than before'), isLeft: true },
  ];
}

/** Where the money came from and where it went, in cash and in the bank. */
export function CashFlowPage() {
  const { t } = useTranslation();
  const print = (profit: Profit) => printReport(t('Cash Flow'), profit, [
    [t('Money in and out'), moneyGrid(profit.money!, t)], [t('Sales'), salesGrid(profit, t)], [t('How customers paid'), paymentsGrid(profit.payments!, t)],
  ], t);
  return (
    <ReportPage title={t('Cash Flow')} about={t('Where the money came from and where it went, in cash and in the bank')} onPrint={print}>
      {(profit) => (
        <>
          <FigureRow figures={figures(profit.money!, t)} />
          <section className="rounded-lg border bg-card">
            <h2 className="border-b px-4 py-2.5 font-semibold">{t('Money in and out')}</h2>
            <GridTable grid={moneyGrid(profit.money!, t)} />
          </section>
          <div className="flex flex-wrap items-start gap-4">
            <section className="min-w-80 flex-1 rounded-lg border bg-card"><GridTable grid={salesGrid(profit, t)} /></section>
            <section className="min-w-[26rem] flex-[1.4] rounded-lg border bg-card"><GridTable grid={paymentsGrid(profit.payments!, t)} /></section>
          </div>
          <Statement profit={profit} />
        </>
      )}
    </ReportPage>
  );
}

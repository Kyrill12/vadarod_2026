import { formatMoney } from '../public/money.js';
import { financeAgent } from './finance-agent.mjs';
import { riskAgent } from './risk-agent.mjs';

const unpaid = (bill) => ['open', 'partially_paid'].includes(bill.status);
const order = { obligation: 0, purchase: 1, receipt: 2 };
const eventOrder = (event) => event.requiredReceiptIds?.length ? 3 : order[event.type];

function project(startDate, endDate, openingBalanceMinor, scheduled, purchase, reserveMinor) {
    const pending = purchase ? [...scheduled, purchase] : [...scheduled];
    pending.sort((a, b) => a.date.localeCompare(b.date) || eventOrder(a) - eventOrder(b));
    let balanceMinor = openingBalanceMinor;
    const events = pending.map((event) => {
        balanceMinor += event.amountMinor;
        return { ...event, balanceMinor };
    });
    const forecast = {
        startDate, endDate, openingBalanceMinor, events, endingBalanceMinor: balanceMinor,
        purchaseDate: purchase?.date ?? null,
        requiredReceiptIds: purchase?.requiredReceiptIds ?? [],
    };
    return { ...forecast, ...riskAgent.assessForecast(forecast, reserveMinor) };
}

export const analyticsAgent = {
    summary(data) {
        const month = data.company.business_date.slice(0, 7);
        const totals = { incoming: 0, outgoing: 0, outstanding: 0 };
        for (const entry of data.transactions) {
            if (entry.status !== 'booked' || !entry.booking_date.startsWith(month)) continue;
            if (entry.amount_minor > 0) totals.incoming += entry.amount_minor;
            else totals.outgoing -= entry.amount_minor;
        }
        for (const bill of data.bills.filter(unpaid)) totals.outstanding += bill.amount_minor - bill.settled_minor;
        return totals;
    },
    describe(data) {
        const summary = this.summary(data);
        return `За текущий месяц поступило ${formatMoney(summary.incoming)}, списано ${formatMoney(summary.outgoing)}. По открытым обязательствам осталось оплатить ${formatMoney(summary.outstanding)}.`;
    },
    simulate(data, options) {
        const position = financeAgent.position(data);
        const { purchaseMinor, reserveMinor = 0, endDate = position.period_end, purchaseBy = endDate } = options;
        const startDate = position.as_of;
        if (!Number.isSafeInteger(purchaseMinor) || purchaseMinor <= 0 ||
            !Number.isSafeInteger(reserveMinor) || reserveMinor < 0) {
            throw new RangeError('Укажите положительную сумму покупки и неотрицательный резерв в копейках.');
        }
        const end = new Date(`${endDate}T00:00:00Z`);
        if (!Number.isFinite(end.getTime()) || end.toISOString().slice(0, 10) !== endDate || endDate < startDate) {
            throw new RangeError('Укажите корректную дату окончания прогноза.');
        }
        const openingBalanceMinor = position.balance.available_minor;
        const obligations = position.outflows.filter(({ date }) => date <= endDate).map((entry) => ({
            id: entry.id, type: 'obligation', date: entry.date,
            amountMinor: -entry.amount_minor, documentRef: entry.document_ref,
        }));
        const receipts = position.inflows.filter(({ date }) => date <= endDate).map((entry) => ({
            id: entry.id, type: 'receipt', date: entry.date,
            amountMinor: entry.amount_minor, documentRef: entry.document_ref,
        }));
        const scheduled = [...obligations, ...receipts];
        const purchase = { type: 'purchase', amountMinor: -purchaseMinor };
        const simulate = (events, expense) => project(startDate, endDate, openingBalanceMinor, events, expense, reserveMinor);
        const today = simulate(scheduled, { ...purchase, date: startDate });
        const todayWithoutReceipts = simulate(obligations, { ...purchase, date: startDate });
        const skip = simulate(scheduled);
        const withoutReceipts = simulate(obligations);
        const receiptDates = [...new Set(receipts.map(({ date }) => date))].filter((date) => date <= purchaseBy).sort();
        const receiptPlans = receiptDates.map((date) => simulate(scheduled, {
            ...purchase, date,
            requiredReceiptIds: receipts.filter((receipt) => receipt.date <= date).map(({ id }) => id),
        }));
        const afterReceipt = receiptPlans.find((plan) => plan.keepsReserve) ?? null;
        const preferredPlan = todayWithoutReceipts.keepsReserve ? 'buy_today' :
            afterReceipt ? 'buy_after_receipt' : skip.keepsReserve ? 'skip_purchase' : null;
        return { today, todayWithoutReceipts, skip, withoutReceipts, afterReceipt, afterNextReceipt: receiptPlans[0], preferredPlan, reserveMinor };
    },
};

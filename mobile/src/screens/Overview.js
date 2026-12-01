import { StyleSheet, Text, View } from 'react-native';
import { monthEnd } from '../calendar';
import { dateLabel, formatMoney, unpaid } from '../format';
import { Card, Empty, TransactionRow, colors } from '../ui';
import UpcomingPayments, { DemoClock } from '../UpcomingPayments';

// Mirrors financeAgent.freeFunds on the server: everything due this month, expected receipts kept apart.
function freeFunds(data, account) {
    const periodEnd = monthEnd(data.company.business_date);
    const due = data.bills.filter((bill) => unpaid(bill) && bill.due_date <= periodEnd);
    const dueMinor = due.reduce((sum, bill) => sum + bill.amount_minor - bill.settled_minor, 0);
    const expected = data.receivables.filter((receipt) => receipt.status === 'expected'
        && receipt.expected_date >= data.company.business_date && receipt.expected_date <= periodEnd);
    return { periodEnd, dueMinor, dueCount: due.length, free: account.available_balance_minor - dueMinor,
        expectedMinor: expected.reduce((sum, receipt) => sum + receipt.amount_minor, 0) };
}

export default function Overview({ data, account, onOpen, autopay, onApprove, onCancelAutopay, onClock }) {
    const funds = freeFunds(data, account);
    const { summary } = data;
    return (
        <>
            <DemoClock today={data.company.business_date} onClock={onClock} />
            <View style={styles.balance}>
                <Text style={styles.balanceLabel}>Доступный баланс</Text>
                <Text style={styles.balanceValue} adjustsFontSizeToFit numberOfLines={1}>{formatMoney(account.available_balance_minor)}</Text>
                <Text style={styles.balanceFooter}>
                    {account.name}{account.held_minor ? ` · удержано ${formatMoney(account.held_minor)}` : ''}
                </Text>
            </View>

            <Card title={`Свободно до ${dateLabel(funds.periodEnd)}`}>
                <Text style={[styles.free, funds.free < 0 && { color: colors.error }]}>
                    {funds.free < 0 ? `Не хватает ${formatMoney(-funds.free)}` : formatMoney(funds.free)}
                </Text>
                <Text style={styles.freeNote}>
                    {funds.dueCount ? `Обязательные платежи: ${formatMoney(funds.dueMinor)}` : 'Обязательных платежей нет'}
                </Text>
                {funds.expectedMinor ? (
                    <Text style={styles.freeNote}>Ожидается поступление {formatMoney(funds.expectedMinor)} — тратить после зачисления</Text>
                ) : null}
            </Card>

            {autopay ? <UpcomingPayments autopay={autopay} onApprove={onApprove} onCancel={onCancelAutopay} /> : null}

            <Card title="За месяц">
                <Metric label="Поступления" value={formatMoney(summary.incoming)} color={colors.success} />
                <Metric label="Списания" value={formatMoney(summary.outgoing)} />
                <Metric label="К оплате" value={formatMoney(summary.outstanding)} />
            </Card>

            <Card title="Последние операции" action="Вся история" onAction={() => onOpen('history')}>
                {data.transactions.length
                    ? data.transactions.slice(0, 5).map((entry) => <TransactionRow key={entry.id} entry={entry} />)
                    : <Empty>На этом счёте пока нет операций.</Empty>}
            </Card>
        </>
    );
}

function Metric({ label, value, color }) {
    return (
        <View style={styles.metric}>
            <Text style={styles.metricLabel}>{label}</Text>
            <Text style={[styles.metricValue, color && { color }]}>{value}</Text>
        </View>
    );
}

const styles = StyleSheet.create({
    balance: { backgroundColor: colors.deep, borderRadius: 22, padding: 20, marginBottom: 14 },
    balanceLabel: { color: '#a8b5cb', fontSize: 14 },
    balanceValue: { color: colors.white, fontSize: 34, fontWeight: '800', marginVertical: 6, letterSpacing: -1 },
    balanceFooter: { color: '#c9d3e3', fontSize: 13 },
    free: { fontSize: 26, fontWeight: '800', color: colors.success, letterSpacing: -0.5 },
    freeNote: { color: colors.muted, marginTop: 4 },
    metric: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    metricLabel: { color: colors.muted, fontSize: 15 },
    metricValue: { color: colors.ink, fontWeight: '700', fontSize: 15 },
});

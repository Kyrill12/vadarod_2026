import Feather from '@expo/vector-icons/Feather';
import { StyleSheet, Text, View } from 'react-native';
import { dateLabel, formatMoney } from './format';
import { Button, Card, Empty } from './ui';
import { glass, themed, useColors } from './theme';

const stages = { week: 'Напоминание за неделю', day: 'Завтра срок', today: 'Срок сегодня' };
const verdicts = (colors) => ({
    pay: { color: colors.success, background: colors.successBg, icon: 'check-circle' },
    wait: { color: colors.warning, background: colors.warningBg, icon: 'clock' },
    short: { color: colors.error, background: colors.errorBg, icon: 'alert-triangle' },
});
const toneColors = (colors) => ({ positive: colors.success, negative: colors.error, warning: colors.warning });

// Demo clock: the demo bank has its own date, so the team can show reminders and autopayments in a few taps.
export function DemoClock({ today, onClock }) {
    const styles = useStyles();
    const colors = useColors();
    return (
        <View style={styles.clock}>
            <Feather name="calendar" size={16} color={colors.muted} />
            <Text style={styles.clockText}>Дата демо: <Text style={styles.clockDate}>{dateLabel(today)}</Text></Text>
            <Button title="−1" kind="secondary" small onPress={() => onClock(-1)} />
            <Button title="+1" kind="secondary" small onPress={() => onClock(1)} />
            <Button title="+7" kind="secondary" small onPress={() => onClock(7)} />
        </View>
    );
}

function Item({ item, onApprove, onCancel }) {
    const styles = useStyles();
    const colors = useColors();
    const verdict = item.analysis && verdicts(colors)[item.analysis.kind];
    const tones = toneColors(colors);
    const daysText = item.days_left > 0 ? `через ${item.days_left} дн.` : item.days_left === 0 ? 'сегодня' : `${dateLabel(item.date)}`;
    return (
        <View style={styles.item}>
            <View style={styles.itemHead}>
                <View style={{ flex: 1 }}>
                    {item.stage && item.status === 'waiting' ? <Text style={styles.stage}>{stages[item.stage]}</Text> : null}
                    <Text style={styles.title}>{item.title}</Text>
                    <Text style={styles.muted}>{item.document_ref ? `${item.document_ref} · ` : 'Регулярный платёж · '}{dateLabel(item.date)} · {daysText}</Text>
                </View>
                <Text style={styles.amount}>{formatMoney(item.amount_minor)}</Text>
            </View>

            {item.status === 'waiting' && verdict ? (
                <>
                    <View style={[styles.verdict, { backgroundColor: verdict.background }]}>
                        <Feather name={verdict.icon} size={16} color={verdict.color} />
                        <View style={{ flex: 1 }}>
                            <Text style={[styles.verdictTitle, { color: verdict.color }]}>{item.analysis.title}</Text>
                            <Text style={styles.verdictText}>{item.analysis.text}</Text>
                        </View>
                    </View>
                    {item.analysis.rows.map((row) => (
                        <View key={row.label} style={styles.row}>
                            <Text style={[styles.muted, { flex: 1 }]}>{row.label}</Text>
                            <Text style={[styles.rowValue, tones[row.tone] && { color: tones[row.tone] }]}>{row.value}</Text>
                        </View>
                    ))}
                    {item.analysis.notes.map((note) => (
                        <Text key={note.text} style={[styles.note, note.tone === 'warning' && styles.noteWarning]}>{note.text}</Text>
                    ))}
                    {item.last_failure ? <Text style={styles.failure}>Прошлая попытка не прошла: {item.last_failure}</Text> : null}
                    <Button title={`Подтвердить автоплатёж на ${dateLabel(item.date)}`} kind={item.analysis.kind === 'pay' ? 'primary' : 'secondary'}
                        onPress={() => onApprove(item)} />
                </>
            ) : null}

            {item.status === 'approved' ? (
                <View style={styles.statusRow}>
                    <Feather name="check" size={16} color={colors.planned} />
                    <Text style={[styles.statusText, { color: colors.planned }]}>Оплатится автоматически {dateLabel(item.date)}</Text>
                    <Button title="Отменить" kind="secondary" small onPress={() => onCancel(item)} />
                </View>
            ) : null}
            {item.status === 'paid' ? (
                <View style={styles.statusRow}><Feather name="check-circle" size={16} color={colors.success} />
                    <Text style={[styles.statusText, { color: colors.success }]}>Оплачено автоматически · {item.result}</Text></View>
            ) : null}
            {item.status === 'failed' ? (
                <View style={styles.statusRow}><Feather name="x-circle" size={16} color={colors.error} />
                    <Text style={[styles.statusText, { color: colors.error }]}>Не проведён: {item.result}</Text></View>
            ) : null}
        </View>
    );
}

// Payments due within a week: reminders a week and a day ahead, with advice, and approval for automatic payment.
export default function UpcomingPayments({ autopay, onApprove, onCancel }) {
    return (
        <Card title="Скоро к оплате">
            {autopay.items.length ? autopay.items.map((item) => (
                <Item key={`${item.id}-${item.status}`} item={item} onApprove={onApprove} onCancel={onCancel} />
            )) : <Empty>В ближайшую неделю платежей нет.</Empty>}
        </Card>
    );
}

const useStyles = themed((colors) => ({
    clock: { ...glass(colors, 999), flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14, paddingLeft: 14, paddingRight: 6, paddingVertical: 6 },
    clockText: { flex: 1, color: colors.muted, fontSize: 13 },
    clockDate: { color: colors.ink, fontWeight: '700' },
    item: { gap: 8, paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    itemHead: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
    stage: { alignSelf: 'flex-start', color: colors.planned, backgroundColor: colors.plannedBg, fontSize: 11, fontWeight: '700', borderRadius: 999,
        paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden', marginBottom: 4 },
    title: { color: colors.ink, fontSize: 15, fontWeight: '700' },
    muted: { color: colors.muted, fontSize: 13 },
    amount: { color: colors.ink, fontSize: 15, fontWeight: '800' },
    verdict: { flexDirection: 'row', gap: 8, padding: 10, borderRadius: 12 },
    verdictTitle: { fontWeight: '700', fontSize: 14 },
    verdictText: { color: colors.ink, fontSize: 13, marginTop: 2 },
    row: { flexDirection: 'row', gap: 8 },
    rowValue: { color: colors.ink, fontWeight: '700', fontSize: 13 },
    note: { color: colors.info, backgroundColor: colors.infoBg, borderRadius: 10, padding: 8, fontSize: 13, overflow: 'hidden' },
    noteWarning: { color: colors.warning, backgroundColor: colors.warningBg },
    failure: { color: colors.error, fontSize: 13 },
    statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    statusText: { flex: 1, fontWeight: '600', fontSize: 13 },
}));

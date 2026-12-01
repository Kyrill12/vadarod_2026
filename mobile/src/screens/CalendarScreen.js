import Feather from '@expo/vector-icons/Feather';
import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { calendarEvents, monthDays, moveMonth } from '../calendar';
import { dateLabel, monthTitle, signedMoney } from '../format';
import RecurringSheet from '../RecurringSheet';
import { Button, Card, Empty, Row } from '../ui';
import { glass, themed, useColors } from '../theme';

const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const labels = { due: 'К оплате', expected: 'Ожидается', booked: 'Проведено', planned: 'Запланировано' };

export default function CalendarScreen({ data, onAsk, recurringOpen, onRecurring, onPlanned }) {
    const styles = useStyles();
    const colors = useColors();
    const today = data.company.business_date;
    const [day, setDay] = useState(today);
    const events = useMemo(() => calendarEvents(data), [data]);
    const selected = events.get(day) ?? [];
    const cells = monthDays(day);

    return (
        <>
            <Pressable style={({ pressed }) => [styles.recurring, pressed && { opacity: 0.7 }]} onPress={() => onRecurring(true)} accessibilityRole="button">
                <View style={styles.recurringIcon}><Feather name="repeat" size={18} color={colors.onAccent} /></View>
                <View style={{ flex: 1 }}>
                    <Text style={styles.recurringTitle}>Регулярные платежи</Text>
                    <Text style={styles.recurringText}>Найти в выписке и запланировать на следующий месяц</Text>
                </View>
                <Feather name="chevron-right" size={20} color={colors.muted} />
            </Pressable>
            {recurringOpen ? (
                <RecurringSheet accountId={data.accountId} onClose={() => onRecurring(false)}
                    onPlanned={(month) => { onPlanned(); setDay(`${month}-01`); }} />
            ) : null}
            <Card>
                <View style={styles.head}>
                    <Pressable onPress={() => setDay(moveMonth(day, -1))} hitSlop={10} accessibilityLabel="Предыдущий месяц">
                        <Feather name="chevron-left" size={22} color={colors.ink} />
                    </Pressable>
                    <Text style={styles.month}>{monthTitle(day)}</Text>
                    <Pressable onPress={() => setDay(moveMonth(day, 1))} hitSlop={10} accessibilityLabel="Следующий месяц">
                        <Feather name="chevron-right" size={22} color={colors.ink} />
                    </Pressable>
                </View>
                <View style={styles.grid}>
                    {weekdays.map((name) => <Text key={name} style={styles.weekday}>{name}</Text>)}
                    {cells.map((date, index) => {
                        if (!date) return <View key={`blank-${index}`} style={styles.cell} />;
                        const types = [...new Set((events.get(date) ?? []).map(({ type }) => type))];
                        const active = date === day;
                        return (
                            <Pressable key={date} style={styles.cell} onPress={() => setDay(date)} accessibilityLabel={dateLabel(date)}>
                                <View style={[styles.dayBubble, active && styles.dayActive, date === today && !active && styles.dayToday]}>
                                    <Text style={[styles.dayText, active && styles.dayTextActive]}>{Number(date.slice(8))}</Text>
                                </View>
                                <View style={styles.dots}>
                                    {types.map((type) => <View key={type} style={[styles.dot, { backgroundColor: colors[type] }]} />)}
                                </View>
                            </Pressable>
                        );
                    })}
                </View>
                <View style={styles.legend}>
                    {Object.entries(labels).map(([type, label]) => (
                        <View key={type} style={styles.legendItem}>
                            <View style={[styles.dot, { backgroundColor: colors[type] }]} />
                            <Text style={styles.legendText}>{label}</Text>
                        </View>
                    ))}
                </View>
                {day !== today ? <Button title="К дате демо" kind="secondary" small onPress={() => setDay(today)} /> : null}
            </Card>

            <Card title={`${dateLabel(day)}${day === today ? ' · дата демо' : ''}`}>
                {selected.length ? selected.map((event, index) => (
                    <Row key={`${event.type}-${event.document}-${index}`}
                        icon={event.type === 'due' ? 'file-text' : event.type === 'planned' ? 'repeat' : event.amount > 0 ? 'arrow-down-left' : 'arrow-up-right'}
                        iconColor={colors[event.type]} title={event.title}
                        subtitle={`${event.overdue ? 'Просрочено' : labels[event.type]}${event.document ? ` · ${event.document}` : ''}${event.type === 'planned' ? ' · по истории платежей' : ''}`}
                        subtitleColor={event.overdue ? colors.error : null}
                        amount={signedMoney(event.amount)} amountColor={event.amount > 0 ? colors.success : null}>
                        {event.type === 'due' ? <Button title="Оплатить" kind="secondary" small onPress={() => onAsk(`Оплати ${event.document}`)} /> : null}
                    </Row>
                )) : <Empty>На этот день событий нет.</Empty>}
            </Card>
        </>
    );
}

const useStyles = themed((colors) => ({
    recurring: { ...glass(colors, 22), flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, marginBottom: 14 },
    recurringIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.planned, alignItems: 'center', justifyContent: 'center' },
    recurringTitle: { color: colors.ink, fontWeight: '700', fontSize: 15 },
    recurringText: { color: colors.muted, fontSize: 13, marginTop: 2 },
    head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
    month: { fontSize: 17, fontWeight: '700', color: colors.ink },
    grid: { flexDirection: 'row', flexWrap: 'wrap' },
    weekday: { width: `${100 / 7}%`, textAlign: 'center', color: colors.muted, fontSize: 12, marginBottom: 6 },
    cell: { width: `${100 / 7}%`, alignItems: 'center', paddingVertical: 4, minHeight: 48 },
    dayBubble: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
    dayActive: { backgroundColor: colors.lime },
    dayToday: { borderWidth: 1.5, borderColor: colors.ink },
    dayText: { color: colors.ink, fontWeight: '600' },
    dayTextActive: { color: colors.onLime, fontWeight: '800' },
    dots: { flexDirection: 'row', gap: 3, height: 6, marginTop: 2 },
    dot: { width: 6, height: 6, borderRadius: 3 },
    legend: { flexDirection: 'row', gap: 14, marginVertical: 10, flexWrap: 'wrap' },
    legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    legendText: { color: colors.muted, fontSize: 13 },
}));

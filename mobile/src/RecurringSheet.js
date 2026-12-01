import Feather from '@expo/vector-icons/Feather';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { api, post } from './api';
import { dateLabel, formatMoney } from './format';
import { Button } from './ui';
import { glass, themed, useColors } from './theme';

const monthsNominative = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const daysIn = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
const rubles = (minor) => String(minor / 100).replace('.', ',');
const toMinor = (text) => Math.round(Number(text.replace(/\s/g, '').replace(',', '.')) * 100);

// Recurring payments the server found in the statement; the user checks dates and amounts and adds them to the calendar.
export default function RecurringSheet({ accountId, onClose, onPlanned }) {
    const styles = useStyles();
    const colors = useColors();
    const [found, setFound] = useState(null);
    const [drafts, setDrafts] = useState({});
    const [planned, setPlanned] = useState([]);
    const [open, setOpen] = useState(null);
    const [error, setError] = useState(null);

    useEffect(() => {
        api(`/api/recurring?account=${encodeURIComponent(accountId)}`).then((result) => {
            setFound(result);
            setPlanned(result.planned);
            setDrafts(Object.fromEntries(result.suggestions.map((item) => {
                const saved = result.planned.find((entry) => entry.key === item.key && entry.date.startsWith(result.month));
                const source = saved ?? item;
                return [item.key, { day: String(Number(source.date.slice(8))), amount: rubles(source.amount_minor) }];
            })));
        }).catch((problem) => setError(problem.message));
    }, [accountId]);

    const isPlanned = (item) => planned.some((entry) => entry.key === item.key && entry.date.startsWith(found.month));
    const edit = (key, patch) => setDrafts((current) => ({ ...current, [key]: { ...current[key], ...patch } }));

    async function add(item) {
        const draft = drafts[item.key];
        const day = Number(draft.day);
        if (!Number.isInteger(day) || day < 1 || day > daysIn(found.month)) throw new Error(`День — от 1 до ${daysIn(found.month)}.`);
        const amountMinor = toMinor(draft.amount);
        const result = await post('/api/recurring/plan', { accountId, key: item.key,
            date: `${found.month}-${String(day).padStart(2, '0')}`, amountMinor });
        setPlanned(result.planned);
        onPlanned(found.month);
    }

    async function remove(item) {
        const result = await post('/api/recurring/unplan', { accountId, key: item.key });
        setPlanned(result.planned);
        onPlanned(found.month);
    }

    const guard = (task) => async () => {
        setError(null);
        try {
            await task();
        } catch (problem) {
            setError(problem.message);
        }
    };

    const monthText = found ? monthsNominative[Number(found.month.slice(5, 7)) - 1] : '';

    return (
        <Modal transparent animationType="slide" visible onRequestClose={onClose}>
            <View style={styles.backdrop}>
                <View style={styles.sheet}>
                    <View style={styles.head}>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.title}>Регулярные платежи</Text>
                            {found ? <Text style={styles.subtitle}>Найдено в выписке · план на {monthText}</Text> : null}
                        </View>
                        <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Закрыть"><Feather name="x" size={22} color={colors.ink} /></Pressable>
                    </View>
                    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
                        {!found && !error ? <ActivityIndicator color={colors.ink} /> : null}
                        {found && !found.suggestions.length ? <Text style={styles.muted}>В выписке нет платежей, которые повторяются каждый месяц.</Text> : null}
                        {found?.suggestions.length ? (
                            <Button title="Добавить все в календарь" onPress={guard(async () => {
                                for (const item of found.suggestions) if (!isPlanned(item)) await add(item);
                            })} disabled={found.suggestions.every(isPlanned)} />
                        ) : null}
                        {(found?.suggestions ?? []).map((item) => {
                            const draft = drafts[item.key] ?? { day: '', amount: '' };
                            const added = isPlanned(item);
                            return (
                                <View key={item.key} style={[styles.item, added && styles.itemAdded]}>
                                    <View style={styles.itemHead}>
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.itemTitle}>{item.title}</Text>
                                            <Text style={styles.muted}>{item.months_in_row} мес. подряд · {item.amount_basis}</Text>
                                        </View>
                                        {added ? <View style={styles.badge}><Feather name="check" size={13} color={colors.planned} /><Text style={styles.badgeText}>В календаре</Text></View> : null}
                                    </View>
                                    {item.invoice ? <Text style={styles.note}>Счёт {item.invoice.document_ref} уже выставлен — он заменит запись.</Text> : null}
                                    {!item.steady_day ? <Text style={styles.warning}>Дата плавает от месяца к месяцу — проверьте день.</Text> : null}
                                    <View style={styles.fields}>
                                        <View style={styles.field}>
                                            <Text style={styles.label}>День ({monthText})</Text>
                                            <TextInput style={styles.input} value={draft.day} keyboardType="number-pad" maxLength={2}
                                                onChangeText={(text) => edit(item.key, { day: text.replace(/\D/g, '') })} accessibilityLabel={`День платежа ${item.title}`} />
                                        </View>
                                        <View style={[styles.field, { flex: 2 }]}>
                                            <Text style={styles.label}>Сумма, BYN</Text>
                                            <TextInput style={styles.input} value={draft.amount} keyboardType="decimal-pad"
                                                onChangeText={(text) => edit(item.key, { amount: text.replace(/[^\d.,\s]/g, '') })} accessibilityLabel={`Сумма платежа ${item.title}`} />
                                        </View>
                                    </View>
                                    <Pressable onPress={() => setOpen(open === item.key ? null : item.key)} style={styles.sourcesToggle} accessibilityRole="button">
                                        <Text style={styles.link}>Откуда взялось ({item.sources.length})</Text>
                                        <Feather name={open === item.key ? 'chevron-up' : 'chevron-down'} size={16} color={colors.muted} />
                                    </Pressable>
                                    {open === item.key ? item.sources.map((source) => (
                                        <View key={`${source.kind}-${source.date}`} style={styles.source}>
                                            <Feather name={source.kind === 'bill' ? 'file-text' : 'arrow-up-right'} size={14} color={colors.muted} />
                                            <Text style={[styles.muted, { flex: 1 }]}>{dateLabel(source.date)} · {source.description}</Text>
                                            <Text style={styles.sourceAmount}>{formatMoney(source.amount_minor)}</Text>
                                        </View>
                                    )) : null}
                                    <View style={styles.actions}>
                                        <Button title={added ? 'Обновить' : 'Добавить в календарь'} kind={added ? 'secondary' : 'primary'} small onPress={guard(() => add(item))} />
                                        {added ? <Button title="Убрать" kind="secondary" small onPress={guard(() => remove(item))} /> : null}
                                    </View>
                                </View>
                            );
                        })}
                        {error ? <Text style={styles.error}>{error}</Text> : null}
                    </ScrollView>
                </View>
            </View>
        </Modal>
    );
}

const useStyles = themed((colors) => ({
    backdrop: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' },
    sheet: { backgroundColor: colors.sheet, borderTopLeftRadius: 28, borderTopRightRadius: 28, maxHeight: '92%', paddingBottom: 24 },
    head: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 18, paddingBottom: 8 },
    title: { fontSize: 18, fontWeight: '800', color: colors.ink },
    subtitle: { color: colors.muted, fontSize: 13, marginTop: 2 },
    body: { paddingHorizontal: 18, gap: 12, paddingBottom: 12 },
    item: { ...glass(colors, 20), padding: 14, gap: 8 },
    itemAdded: { borderColor: colors.planned },
    itemHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
    itemTitle: { color: colors.ink, fontWeight: '700', fontSize: 16 },
    muted: { color: colors.muted, fontSize: 13 },
    badge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: colors.plannedBg },
    badgeText: { color: colors.planned, fontSize: 12, fontWeight: '700' },
    note: { color: colors.info, backgroundColor: colors.infoBg, borderRadius: 10, padding: 8, fontSize: 13, overflow: 'hidden' },
    warning: { color: colors.warning, backgroundColor: colors.warningBg, borderRadius: 10, padding: 8, fontSize: 13, overflow: 'hidden' },
    fields: { flexDirection: 'row', gap: 8 },
    field: { flex: 1, gap: 4 },
    label: { color: colors.muted, fontSize: 12, fontWeight: '600' },
    input: { minHeight: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 12, fontSize: 16, color: colors.ink, backgroundColor: colors.field },
    sourcesToggle: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 32 },
    link: { color: colors.planned, fontWeight: '600', fontSize: 13 },
    source: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    sourceAmount: { color: colors.ink, fontWeight: '600', fontSize: 13 },
    actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
    error: { color: colors.error, textAlign: 'center' },
}));

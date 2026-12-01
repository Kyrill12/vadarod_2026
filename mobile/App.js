import Feather from '@expo/vector-icons/Feather';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, post } from './src/api';
import ConfirmSheet from './src/ConfirmSheet';
import { dateLabel, formatMoney } from './src/format';
import { notify } from './src/notifications';
import Assistant from './src/screens/Assistant';
import CalendarScreen from './src/screens/CalendarScreen';
import History from './src/screens/History';
import Overview from './src/screens/Overview';
import Payments from './src/screens/Payments';
import { Button, colors } from './src/ui';

const tabs = [
    ['overview', 'Обзор', 'grid'],
    ['history', 'Операции', 'clock'],
    ['payments', 'Платежи', 'credit-card'],
    ['calendar', 'Календарь', 'calendar'],
    ['assistant', 'Помощник', 'message-circle'],
];
const greeting = { id: 'hello', sender: 'assistant', text: 'Привет! Могу показать баланс и свободные деньги, найти счета к оплате или подготовить поручение.' };

export default function App() {
    return (
        <SafeAreaProvider>
            <StatusBar style="dark" />
            <Main />
        </SafeAreaProvider>
    );
}

function Main() {
    const insets = useSafeAreaInsets();
    const [tab, setTab] = useState('overview');
    const [accountId, setAccountId] = useState('acc_main');
    const [data, setData] = useState(null);
    const [error, setError] = useState(null);
    const [refreshing, setRefreshing] = useState(false);
    const [messages, setMessages] = useState([greeting]);
    const [pending, setPending] = useState(false);
    const [confirming, setConfirming] = useState(null);
    const [recurringOpen, setRecurringOpen] = useState(false);
    const [autopay, setAutopay] = useState(null);
    const sending = useRef(false);
    const nextId = useRef(0);
    const requested = useRef(accountId);
    const notified = useRef(new Set());

    const refresh = useCallback(async (id) => {
        requested.current = id;
        try {
            const [result, upcoming] = await Promise.all([
                api(`/api/dashboard?account=${encodeURIComponent(id)}`),
                api(`/api/autopay?account=${encodeURIComponent(id)}`).catch(() => null),
            ]);
            if (requested.current !== id) return;
            setData(result);
            setAutopay(upcoming);
            setError(null);
        } catch (problem) {
            if (requested.current === id) setError(problem.message);
        }
    }, []);

    useEffect(() => { refresh(accountId); }, [accountId, refresh]);

    // A notification a week before, the day before and on the day, once per payment and stage.
    useEffect(() => {
        for (const item of autopay?.items ?? []) {
            if (item.status !== 'waiting' || !item.stage) continue;
            const key = `${item.id}:${item.stage}`;
            if (notified.current.has(key)) continue;
            notified.current.add(key);
            const when = item.stage === 'week' ? `${dateLabel(item.date)}` : item.stage === 'day' ? 'завтра' : 'сегодня';
            notify(`К оплате ${when}: ${item.title}`, `${formatMoney(item.amount_minor)}. ${item.analysis?.title ?? ''}. Подтвердите автоплатёж в ФинПилоте.`);
        }
    }, [autopay]);

    const say = (sender, text, extra) => {
        const message = { id: `m${nextId.current++}`, sender, text, ...extra };
        setMessages((list) => [...list, message]);
        return message.id;
    };
    const patchMessage = (id, patch) => setMessages((list) => list.map((message) => message.id === id ? { ...message, ...patch } : message));

    async function send(message, { voice = false } = {}) {
        if (sending.current || !data || data.accountId !== accountId) return;
        sending.current = true;
        setTab('assistant');
        setPending(true);
        say('user', message);
        const waiting = say('assistant', 'Готовлю ответ…');
        try {
            const { reply, order, card } = await post('/api/chat', { message, accountId: data.accountId });
            patchMessage(waiting, { text: card?.lead ?? reply, order, card });
            if (voice && order) {
                const amount = formatMoney(order.amount_minor).replace('BYN', 'белорусских рублей');
                return `Подготовлен черновик. Получатель: ${order.counterparty_name}. Сумма: ${amount}. Проверьте и подтвердите после остановки.`;
            }
            return reply;
        } catch (problem) {
            patchMessage(waiting, { text: problem.message });
            return problem.message;
        } finally {
            sending.current = false;
            setPending(false);
        }
    }

    const showOrder = (updated) => setMessages((list) => list.map((message) => message.order?.id === updated.id ? { ...message, order: updated } : message));

    async function confirmed(updated) {
        const scheduled = confirming?.executeOn;
        setConfirming(null);
        if (scheduled) {
            say('assistant', updated.status === 'paid' ? `Автоплатёж проведён сразу: срок ${dateLabel(scheduled)} уже наступил.`
                : `Автоплатёж подтверждён: ${updated.title}, ${formatMoney(updated.amount_minor)}. Проведу его ${dateLabel(scheduled)}, если в этот день хватит денег.`);
        } else {
            showOrder(updated);
            say('assistant', 'Платёж подтверждён и проведён. Баланс и выписка обновлены.');
        }
        await refresh(data.accountId);
    }

    async function approveAutopay(item) {
        try {
            const { order, executeOn } = await post('/api/autopay/prepare', { accountId: data.accountId, itemId: item.id });
            setConfirming({ order, executeOn, itemId: item.id });
        } catch (problem) {
            say('assistant', problem.message);
        }
    }

    async function cancelAutopay(item) {
        try {
            await post('/api/autopay/cancel', { accountId: data.accountId, itemId: item.id });
            say('assistant', `Автоплатёж отменён: ${item.title}.`);
        } catch (problem) {
            say('assistant', problem.message);
        }
        await refresh(data.accountId);
    }

    // Demo clock: move the sandbox date and report the autopayments that ran.
    async function moveClock(days) {
        try {
            const { date, done } = await post('/api/clock', { days });
            for (const entry of done.filter(({ accountId: owner }) => owner === data.accountId)) {
                const text = entry.status === 'paid' ? `Автоплатёж проведён: ${entry.title}, ${formatMoney(entry.amount_minor)}.`
                    : `Автоплатёж не проведён: ${entry.title}. ${entry.result}`;
                say('assistant', text);
                notify(entry.status === 'paid' ? 'Платёж проведён' : 'Платёж не проведён', text);
            }
            say('assistant', `Дата демо: ${dateLabel(date)}.`);
        } catch (problem) {
            say('assistant', problem.message);
        }
        await refresh(data.accountId);
    }

    async function orderAction(order, action) {
        // Confirmation needs an SMS code or a signature, collected in its own sheet.
        if (action === 'confirm') {
            setConfirming({ order });
            return;
        }
        try {
            showOrder(await post(`/api/orders/${encodeURIComponent(order.id)}/${action}`));
            say('assistant', 'Черновик отменён.');
        } catch (problem) {
            setMessages((list) => list.map((message) => message.order?.id === order.id
                ? { ...message, order: { ...message.order, error: problem.message } } : message));
            say('assistant', problem.message);
        }
        await refresh(data.accountId);
    }

    function chooseAccount(id) {
        if (id === accountId) return;
        setAccountId(id);
        const account = data.accounts.find((entry) => entry.id === id);
        say('assistant', `Выбран счёт «${account.name}».`);
    }

    async function pullToRefresh() {
        setRefreshing(true);
        await refresh(accountId);
        setRefreshing(false);
    }

    const account = data?.accounts.find(({ id }) => id === data.accountId);
    const screens = {
        overview: () => <Overview data={data} account={account} onOpen={setTab} autopay={autopay}
            onApprove={approveAutopay} onCancelAutopay={cancelAutopay} onClock={moveClock} />,
        history: () => <History data={data} />,
        payments: () => <Payments data={data} onAsk={send} onOrderAction={orderAction} />,
        calendar: () => <CalendarScreen data={data} onAsk={send} recurringOpen={recurringOpen}
            onRecurring={setRecurringOpen} onPlanned={() => refresh(data.accountId)} />,
    };

    return (
        <View style={[styles.app, { paddingTop: insets.top }]}>
            <View style={styles.header}>
                <View style={styles.brand}>
                    <View style={styles.brandIcon}><Feather name="trending-up" size={18} color={colors.deep} /></View>
                    <View>
                        <Text style={styles.brandName}>ФинПилот</Text>
                        <Text style={styles.brandSub}>{data ? `${data.company.name} · ${dateLabel(data.company.business_date)}` : 'Банк для бизнеса'}</Text>
                    </View>
                </View>
                <View style={styles.sandbox}><View style={styles.sandboxDot} /><Text style={styles.sandboxText}>Песочница</Text></View>
            </View>
            {data ? (
                <View style={styles.accounts}>
                    {data.accounts.map((entry) => (
                        <Pressable key={entry.id} onPress={() => chooseAccount(entry.id)} accessibilityRole="button"
                            accessibilityState={{ selected: entry.id === accountId }}
                            style={[styles.accountChip, entry.id === accountId && styles.accountChipActive]}>
                            <Text style={[styles.accountText, entry.id === accountId && styles.accountTextActive]}>{entry.name}</Text>
                        </Pressable>
                    ))}
                </View>
            ) : null}

            <KeyboardAvoidingView style={styles.body} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
                {!data ? (
                    <View style={styles.center}>
                        {error ? (
                            <>
                                <Text style={styles.error}>{error}</Text>
                                <Button title="Повторить" onPress={() => refresh(accountId)} />
                            </>
                        ) : <ActivityIndicator size="large" color={colors.deep} />}
                    </View>
                ) : tab === 'assistant' ? (
                    <Assistant key={accountId} account={account} messages={messages}
                        pending={pending || data.accountId !== accountId} onSend={send} onOrderAction={orderAction}
                        onOpen={() => { setTab('calendar'); setRecurringOpen(true); }} />
                ) : (
                    <ScrollView contentContainerStyle={styles.content}
                        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pullToRefresh} />}>
                        {error ? <Text style={styles.error}>{error}</Text> : null}
                        {screens[tab]()}
                    </ScrollView>
                )}
            </KeyboardAvoidingView>

            <View style={[styles.tabBar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
                {tabs.map(([key, label, icon]) => {
                    const active = key === tab;
                    return (
                        <Pressable key={key} style={styles.tab} onPress={() => setTab(key)} accessibilityRole="tab" accessibilityState={{ selected: active }}>
                            <Feather name={icon} size={22} color={active ? colors.deep : colors.muted} />
                            <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{label}</Text>
                        </Pressable>
                    );
                })}
            </View>
            {confirming ? (
                <ConfirmSheet order={confirming.order} accountId={confirming.order.account_id} executeOn={confirming.executeOn}
                    itemId={confirming.itemId} onClose={() => setConfirming(null)} onDone={confirmed} />
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    app: { flex: 1, backgroundColor: colors.bg },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 10 },
    brand: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 },
    brandIcon: { width: 36, height: 36, borderRadius: 11, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' },
    brandName: { fontSize: 19, fontWeight: '800', color: colors.ink, letterSpacing: -0.5 },
    brandSub: { fontSize: 12, color: colors.muted },
    sandbox: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.white, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, borderWidth: 1, borderColor: colors.line },
    sandboxDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#22c55e' },
    sandboxText: { fontSize: 12, color: colors.ink, fontWeight: '600' },
    accounts: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 16, gap: 8, paddingBottom: 10 },
    accountChip: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line },
    accountChipActive: { backgroundColor: colors.deep, borderColor: colors.deep },
    accountText: { color: colors.ink, fontWeight: '600', fontSize: 13 },
    accountTextActive: { color: colors.white },
    body: { flex: 1 },
    content: { padding: 16, paddingBottom: 24 },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
    error: { color: colors.error, textAlign: 'center', marginBottom: 12 },
    tabBar: { flexDirection: 'row', backgroundColor: colors.white, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: 8 },
    tab: { flex: 1, alignItems: 'center', gap: 3 },
    tabLabel: { fontSize: 10.5, color: colors.muted, fontWeight: '600' },
    tabLabelActive: { color: colors.deep },
});

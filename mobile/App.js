import Feather from '@expo/vector-icons/Feather';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, hosted, post } from './src/api';
import ConfirmSheet from './src/ConfirmSheet';
import HostedAccess from './src/HostedAccess';
import { dateLabel, formatMoney } from './src/format';
import { notify } from './src/notifications';
import Assistant from './src/screens/Assistant';
import CalendarScreen from './src/screens/CalendarScreen';
import History from './src/screens/History';
import Overview from './src/screens/Overview';
import Payments from './src/screens/Payments';
import { Backdrop, ThemeProvider, themed, useColors, useThemeToggle } from './src/theme';
import { Button } from './src/ui';

// The assistant has its own round button next to the bar, as in the lime glass design.
const tabs = [
    ['overview', 'Обзор', 'grid'],
    ['history', 'Операции', 'clock'],
    ['payments', 'Платежи', 'credit-card'],
    ['calendar', 'Календарь', 'calendar'],
];
const greeting = { id: 'hello', sender: 'assistant', text: 'Привет! Могу показать баланс и свободные деньги, найти счета к оплате или подготовить поручение.' };

export default function App() {
    return (
        <SafeAreaProvider>
            <ThemeProvider>
                {hosted ? <HostedAccess><Main /></HostedAccess> : <Main />}
            </ThemeProvider>
        </SafeAreaProvider>
    );
}

function Main() {
    const colors = useColors();
    const styles = useStyles();
    const theme = useThemeToggle();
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
            const { reply, order, card, lead, results } = await post('/api/chat', { message, accountId: data.accountId });
            if (results?.length) {
                const answers = results.map((result, index) => ({
                    id: `${waiting}-${index}`, sender: 'assistant', text: result.card?.lead ?? result.reply,
                    order: result.order, card: result.card,
                }));
                if (lead) answers.unshift({ id: waiting, sender: 'assistant', text: lead });
                setMessages((list) => list.flatMap((item) => item.id === waiting ? answers : [item]));
                if (voice && results.some((result) => result.order)) {
                    return [lead, ...results.map((result) => result.order
                        ? `Подготовлен черновик для получателя «${result.order.counterparty_name}» на ${formatMoney(result.order.amount_minor)}.`
                        : result.reply), 'Проверьте и подтвердите платежи после остановки.']
                        .filter(Boolean).join(' ').replaceAll('BYN', 'белорусских рублей');
                }
                return reply;
            }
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
            const { date, done, arrived = [] } = await post('/api/clock', { days });
            for (const entry of arrived.filter(({ accountId: owner }) => owner === data.accountId)) {
                const text = `Поступили деньги: ${formatMoney(entry.amount_minor)} от ${entry.title}${entry.document_ref ? ` по ${entry.document_ref}` : ''}.`;
                say('assistant', text);
                notify('Деньги поступили на счёт', text);
            }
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
            <StatusBar style={colors.scheme === 'dark' ? 'light' : 'dark'} />
            <Backdrop />
            <View style={styles.header}>
                <View style={styles.brand}>
                    <Text style={styles.brandSub} numberOfLines={1}>{data ? `${data.company.name} · ${dateLabel(data.company.business_date)}` : 'Банк для бизнеса'}</Text>
                    <Text style={styles.brandName}>ФинПилот</Text>
                </View>
                <View style={styles.headerActions}>
                    <View style={styles.sandbox}><View style={styles.sandboxDot} /><Text style={styles.sandboxText}>Песочница</Text></View>
                    <Pressable style={({ pressed }) => [styles.themeButton, pressed && { opacity: 0.6 }]} onPress={theme.toggle}
                        accessibilityRole="button" accessibilityLabel={theme.scheme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}>
                        <Feather name={theme.scheme === 'dark' ? 'sun' : 'moon'} size={18} color={colors.ink} />
                    </Pressable>
                </View>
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
                        ) : <ActivityIndicator size="large" color={colors.ink} />}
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

            <View style={[styles.dock, { paddingBottom: Math.max(insets.bottom, 12) }]}>
                <View style={styles.tabBar} accessibilityRole="tablist">
                    {tabs.map(([key, label, icon]) => {
                        const active = key === tab;
                        return (
                            <Pressable key={key} style={[styles.tab, active && styles.tabActive]} onPress={() => setTab(key)}
                                accessibilityRole="tab" accessibilityState={{ selected: active }}>
                                <Feather name={icon} size={20} color={active ? colors.onLime : colors.barInactive} />
                                <Text style={[styles.tabLabel, active && styles.tabLabelActive]} numberOfLines={1}>{label}</Text>
                            </Pressable>
                        );
                    })}
                </View>
                <Pressable style={[styles.assistantButton, tab === 'assistant' && styles.assistantActive]} onPress={() => setTab('assistant')}
                    accessibilityRole="tab" accessibilityLabel="Помощник" accessibilityState={{ selected: tab === 'assistant' }}>
                    <Feather name="message-circle" size={24} color={colors.onLime} />
                </Pressable>
            </View>
            {confirming ? (
                <ConfirmSheet order={confirming.order} accountId={confirming.order.account_id} executeOn={confirming.executeOn}
                    itemId={confirming.itemId} onClose={() => setConfirming(null)} onDone={confirmed} />
            ) : null}
        </View>
    );
}

const useStyles = themed((colors) => ({
    app: { flex: 1, backgroundColor: colors.bg },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 10 },
    brand: { flexShrink: 1 },
    brandName: { fontSize: 28, fontWeight: '800', color: colors.ink, letterSpacing: -0.9 },
    brandSub: { fontSize: 13, fontWeight: '600', color: colors.muted },
    sandbox: { ...glassPill(colors), flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, height: 36 },
    sandboxDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.lime },
    sandboxText: { fontSize: 12, color: colors.ink, fontWeight: '600' },
    headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    themeButton: { ...glassPill(colors), width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    accounts: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 16, gap: 8, paddingBottom: 10 },
    accountChip: { ...glassPill(colors), paddingHorizontal: 16, minHeight: 40, justifyContent: 'center' },
    accountChipActive: { backgroundColor: colors.chipActive, borderColor: colors.chipActive },
    accountText: { color: colors.ink, fontWeight: '600', fontSize: 14 },
    accountTextActive: { color: colors.onChipActive },
    body: { flex: 1 },
    content: { padding: 16, paddingBottom: 24 },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
    error: { color: colors.error, textAlign: 'center', marginBottom: 12 },
    dock: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingTop: 8 },
    tabBar: { flex: 1, flexDirection: 'row', padding: 6, borderRadius: 999, backgroundColor: colors.bar, borderWidth: 1, borderColor: colors.barBorder,
        shadowColor: colors.shadow, shadowOpacity: 0.3, shadowRadius: 18, shadowOffset: { width: 0, height: 10 }, elevation: 8 },
    tab: { flex: 1, height: 54, borderRadius: 999, alignItems: 'center', justifyContent: 'center', gap: 3 },
    tabActive: { backgroundColor: colors.lime },
    tabLabel: { fontSize: 10, color: colors.barInactive, fontWeight: '600' },
    tabLabelActive: { color: colors.onLime, fontWeight: '700' },
    assistantButton: { width: 66, height: 66, borderRadius: 33, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.lime,
        borderWidth: 1, borderColor: 'rgba(255,255,255,0.6)', shadowColor: colors.lime, shadowOpacity: 0.45, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 8 },
    assistantActive: { borderWidth: 3, borderColor: colors.ink },
}));

function glassPill(colors) {
    return { borderRadius: 999, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.surfaceBorder };
}

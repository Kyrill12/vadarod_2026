import Feather from '@expo/vector-icons/Feather';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { post } from './api';
import { formatMoney, shortDate } from './format';
import { Sheet, useSheetStyles } from './Sheet';
import { glass, themed, useColors } from './theme';
import { Button } from './ui';

const price = (plan) => plan.trial_days ? `Пробный · ${plan.trial_days} дней бесплатно` : plan.free ? 'Бесплатно' : plan.price_minor ? `${formatMoney(plan.price_minor)} в месяц` : 'Цена уточняется';
const upTo = (count) => count === null ? 'Счета без ограничений' : `До ${count} ${count === 1 ? 'счёта' : 'счетов'} в банке`;
const whatIf = { basic: '«Что если»: базовый прогноз', extended: '«Что если»: свой резерв и покупка после поступления', full: '«Что если»: полный прогноз с задержкой поступлений' };
const minutes = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

// What a plan includes, line by line; a missing feature is shown crossed out so plans are easy to compare.
const features = (plan) => [
    ['message-circle', `${plan.weekly_requests} запросов к помощнику в неделю`, true],
    ['credit-card', upTo(plan.accounts), true],
    ['mic', plan.voice_seconds === null ? 'Голос без ограничений' : `Голос: ${plan.voice_seconds / 60} мин в неделю`, true],
    ['repeat', plan.autopay === null ? 'Автоплатежи без ограничений' : `До ${plan.autopay} автоплатежей заранее`, true],
    ['trending-up', whatIf[plan.what_if] ?? 'Прогноз «Что если»', Boolean(plan.what_if)],
    ['search', plan.search_days === null ? 'Поиск по всей истории' : `Поиск за ${plan.search_days} дней`, true],
    ['layers', plan.multi_actions > 1 ? `До ${plan.multi_actions} действий в одном сообщении` : 'Несколько действий в одном сообщении', plan.multi_actions > 1],
    ['download', 'Выгрузка выписки в Excel', plan.reports],
];

const days = (count) => `${count} ${count % 10 === 1 && count % 100 !== 11 ? 'день'
    : [2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100) ? 'дня' : 'дней'}`;

// The plans side by side, this week's usage and the switch between them.
// When the Start trial is over the sheet cannot be closed: the app continues only on a paid plan.
export default function PlansSheet({ tariff, reason, onClose, onChanged }) {
    const sheet = useSheetStyles();
    const styles = useStyles();
    const colors = useColors();
    const [error, setError] = useState(null);
    const share = tariff.limit ? Math.min(1, tariff.used / tariff.limit) : 1;
    const { trial } = tariff;

    async function choose(plan) {
        setError(null);
        try {
            onChanged(await post('/api/plan', { plan: plan.id }));
        } catch (problem) {
            setError(problem.message);
        }
    }

    return (
        <Sheet title={trial?.expired ? 'Выберите тариф' : 'Тариф'} onClose={trial?.expired ? null : onClose}>
            {reason ? <Text style={styles.warning}>{reason}</Text> : null}
            {trial?.active ? (
                <Text style={styles.trial}>Пробный период до {shortDate(trial.ends_on)} · осталось {days(trial.days_left)}. После него для работы нужен платный тариф.</Text>
            ) : null}
            <View style={sheet.summary}>
                <Text style={sheet.summaryText}>Сейчас · {tariff.plan.name}</Text>
                <Text style={sheet.summaryAmount}>{tariff.remaining} из {tariff.limit}</Text>
                <Text style={sheet.summaryText}>запросов к помощнику осталось на неделе · обновится {shortDate(tariff.resets_on)}</Text>
                <View style={styles.track}><View style={[styles.fill, { width: `${Math.round(share * 100)}%` }]} /></View>
                <Text style={sheet.summaryText}>Счетов: {tariff.accounts.count}{tariff.accounts.limit === null ? '' : ` из ${tariff.accounts.limit}`}</Text>
                {tariff.voice.limit_seconds !== null ? (
                    <Text style={sheet.summaryText}>Голос: осталось {minutes(tariff.voice.remaining_seconds)} из {minutes(tariff.voice.limit_seconds)}</Text>
                ) : null}
            </View>
            {tariff.accounts.limit !== null && tariff.accounts.count > tariff.accounts.limit ? (
                <Text style={styles.warning}>На этом тарифе меньше счетов, чем открыто. Открытые счета работают, но новый открыть нельзя.</Text>
            ) : null}
            {tariff.plans.map((plan) => {
                const active = plan.id === tariff.plan.id;
                return (
                    <View key={plan.id} style={[styles.plan, active && styles.planActive]}>
                        <View style={styles.planHead}>
                            <Text style={styles.planName}>{plan.name}</Text>
                            <Text style={[styles.price, plan.free && { color: colors.success }]}>{price(plan)}</Text>
                        </View>
                        {features(plan).map(([icon, text, included]) => <Feature key={icon} icon={icon} text={text} included={included} />)}
                        {active ? <Text style={[styles.current, trial?.expired && { color: colors.error }]}>{trial?.expired ? 'Пробный период закончился' : 'Ваш тариф'}</Text>
                            : plan.trial_days && trial?.used ? <Text style={styles.used}>Пробный период уже использован</Text>
                            : <Button title={`Перейти на ${plan.name}`} kind={plan.weekly_requests > tariff.plan.weekly_requests ? 'primary' : 'secondary'}
                                small onPress={() => choose(plan)} />}
                    </View>
                );
            })}
            <Text style={sheet.hint}>Песочница: оплата не подключена, тариф меняется сразу. Запросом считается каждое сообщение помощнику, в том числе голосовое.</Text>
            {error ? <Text style={sheet.error}>{error}</Text> : null}
        </Sheet>
    );
}

function Feature({ icon, text, included }) {
    const styles = useStyles();
    const colors = useColors();
    return (
        <View style={styles.feature}>
            <Feather name={included ? icon : 'x'} size={14} color={included ? colors.muted : colors.error} />
            <Text style={[styles.featureText, !included && styles.featureOff]}>{text}</Text>
        </View>
    );
}

const useStyles = themed((colors) => ({
    track: { height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.16)', marginVertical: 6, overflow: 'hidden' },
    fill: { height: 6, borderRadius: 3, backgroundColor: colors.lime },
    warning: { color: colors.warning, backgroundColor: colors.warningBg, borderRadius: 12, padding: 10, fontSize: 13, overflow: 'hidden' },
    plan: { ...glass(colors, 20), padding: 14, gap: 8 },
    planActive: { borderColor: colors.lime, borderWidth: 2 },
    planHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 },
    planName: { color: colors.ink, fontSize: 18, fontWeight: '800' },
    price: { color: colors.muted, fontWeight: '700', fontSize: 13 },
    feature: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    featureText: { color: colors.ink, fontSize: 14, flexShrink: 1 },
    featureOff: { color: colors.muted, textDecorationLine: 'line-through' },
    current: { color: colors.success, fontWeight: '700', fontSize: 13 },
    used: { color: colors.muted, fontWeight: '600', fontSize: 13 },
    trial: { color: colors.ink, backgroundColor: colors.successBg, borderRadius: 12, padding: 10, fontSize: 13, overflow: 'hidden' },
}));

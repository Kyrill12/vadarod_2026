import Feather from '@expo/vector-icons/Feather';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { categories, dateLabel, formatMoney, orderStatuses, signedMoney } from './format';
import { glass, themed, useColors } from './theme';

export { useColors } from './theme';

export function Card({ title, action, onAction, children, style }) {
    const styles = useStyles();
    return (
        <View style={[styles.card, style]}>
            {title ? (
                <View style={styles.cardHead}>
                    <Text style={styles.cardTitle}>{title}</Text>
                    {action ? <Pressable onPress={onAction} hitSlop={8}><Text style={styles.link}>{action}</Text></Pressable> : null}
                </View>
            ) : null}
            {children}
        </View>
    );
}

export function Empty({ children }) {
    return <Text style={useStyles().empty}>{children}</Text>;
}

export function Button({ title, onPress, kind = 'primary', disabled, small }) {
    const styles = useStyles();
    const colors = useColors();
    const [busy, setBusy] = useState(false);
    async function press() {
        if (busy) return;
        setBusy(true);
        try {
            await onPress();
        } finally {
            setBusy(false);
        }
    }
    const textStyle = kind === 'primary' ? styles.buttonPrimaryText : styles.buttonText;
    return (
        <Pressable onPress={press} disabled={disabled || busy} accessibilityRole="button"
            style={({ pressed }) => [styles.button, kind === 'primary' && styles.buttonPrimary, small && styles.buttonSmall,
                (pressed || busy || disabled) && styles.pressed]}>
            {busy ? <ActivityIndicator color={kind === 'primary' ? colors.onLime : colors.ink} /> : <Text style={textStyle}>{title}</Text>}
        </Pressable>
    );
}

export function Row({ icon, iconColor, title, subtitle, subtitleColor, amount, amountColor, note, children }) {
    const styles = useStyles();
    const colors = useColors();
    return (
        <View style={styles.row}>
            <View style={[styles.avatar, iconColor && { backgroundColor: iconColor }]}>
                <Feather name={icon} size={18} color={iconColor ? colors.onAccent : colors.ink} />
            </View>
            <View style={styles.rowCopy}>
                <Text style={styles.rowTitle} numberOfLines={1}>{title}</Text>
                {subtitle ? <Text style={[styles.rowSubtitle, subtitleColor && { color: subtitleColor }]} numberOfLines={1}>{subtitle}</Text> : null}
            </View>
            <View style={styles.rowMoney}>
                {amount ? <Text style={[styles.amount, amountColor && { color: amountColor }]}>{amount}</Text> : null}
                {note ? <Text style={styles.rowSubtitle}>{note}</Text> : null}
                {children}
            </View>
        </View>
    );
}

export function TransactionRow({ entry, onPress }) {
    const colors = useColors();
    const incoming = entry.amount_minor > 0;
    const row = (
        <Row icon={incoming ? 'arrow-down-left' : 'arrow-up-right'} iconColor={incoming ? colors.success : null}
            title={entry.description}
            subtitle={`${categories[entry.category] ?? entry.category} · ${dateLabel(entry.booking_date ?? entry.occurred_at)}`}
            amount={signedMoney(entry.amount_minor)} amountColor={incoming && entry.status === 'booked' ? colors.success : null}
            note={{ pending: 'В обработке', cancelled: 'Отменена' }[entry.status]} />
    );
    if (!onPress) return row;
    return (
        <Pressable onPress={() => onPress(entry)} accessibilityRole="button" accessibilityHint="Открыть подробности операции"
            style={({ pressed }) => pressed && { opacity: 0.6 }}>
            {row}
        </Pressable>
    );
}

export function OrderCard({ order, onAction }) {
    const styles = useStyles();
    const colors = useColors();
    return (
        <View style={styles.order}>
            <Text style={styles.orderTitle}>{formatMoney(order.amount_minor)} · {order.counterparty_name}</Text>
            <Text style={styles.rowSubtitle}>{orderStatuses[order.status]}{order.document_ref ? ` · ${order.document_ref}` : ''}</Text>
            {(order.warnings ?? []).map((warning) => (
                <View key={warning} style={styles.warning}>
                    <Feather name="alert-triangle" size={14} color={colors.warning} />
                    <Text style={styles.warningText}>{warning}</Text>
                </View>
            ))}
            {order.error ? <Text style={styles.errorText}>{order.error}</Text> : null}
            {order.status === 'draft' ? (
                <View style={styles.orderActions}>
                    {order.blocked ? null : <Button title="Подтвердить платёж" onPress={() => onAction(order, 'confirm')} />}
                    <Button title="Отменить" kind="secondary" onPress={() => onAction(order, 'cancel')} />
                </View>
            ) : null}
        </View>
    );
}

const useStyles = themed((colors) => ({
    card: { ...glass(colors, 24), padding: 16, marginBottom: 14 },
    cardHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
    cardTitle: { fontSize: 17, fontWeight: '800', color: colors.ink, letterSpacing: -0.3 },
    link: { color: colors.muted, fontWeight: '600' },
    empty: { color: colors.muted, paddingVertical: 12 },
    button: { minHeight: 44, paddingHorizontal: 18, borderRadius: 999, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.surfaceBorder, backgroundColor: colors.surface },
    buttonPrimary: { backgroundColor: colors.lime, borderColor: colors.lime },
    buttonSmall: { minHeight: 36, paddingHorizontal: 14 },
    buttonText: { color: colors.ink, fontWeight: '600' },
    buttonPrimaryText: { color: colors.onLime, fontWeight: '700' },
    pressed: { opacity: 0.6 },
    row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    avatar: { width: 38, height: 38, borderRadius: 12, backgroundColor: colors.avatar, alignItems: 'center', justifyContent: 'center' },
    rowCopy: { flex: 1, minWidth: 0 },
    rowTitle: { color: colors.ink, fontWeight: '600', fontSize: 15 },
    rowSubtitle: { color: colors.muted, fontSize: 13, marginTop: 2 },
    rowMoney: { alignItems: 'flex-end', gap: 4 },
    amount: { color: colors.ink, fontWeight: '700', fontSize: 15 },
    order: { ...glass(colors, 20), padding: 14, gap: 6, marginTop: 8 },
    orderTitle: { fontSize: 16, fontWeight: '700', color: colors.ink },
    warning: { flexDirection: 'row', gap: 6, alignItems: 'flex-start', backgroundColor: colors.warningBg, borderRadius: 10, padding: 8 },
    warningText: { flex: 1, color: colors.warning, fontSize: 13 },
    errorText: { color: colors.error, fontSize: 13 },
    orderActions: { flexDirection: 'row', gap: 8, marginTop: 6, flexWrap: 'wrap' },
}));

import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { dateLabel, formatMoney } from './format';
import { Button } from './ui';
import { glass, themed, useColors } from './theme';

const palette = (colors) => ({
    toneColors: { positive: colors.success, negative: colors.error, warning: colors.warning, info: colors.info },
    badgeBackgrounds: { warning: colors.warningBg, info: colors.infoBg },
    heroBackgrounds: { positive: colors.successBg, negative: colors.errorBg },
});

function BalanceChart({ chart, styles, colors }) {
    const points = chart.points;
    const values = points.map(({ balance }) => balance);
    const low = Math.min(...values);
    const high = Math.max(...values);
    const min = low < 0 && high > 0 ? low : Math.min(low, high - 100);
    const x = (index) => 6 + 288 * index / (points.length - 1);
    const y = (value) => 8 + 74 * (high - value) / (high - min);
    const path = points.map(({ balance }, index) => index ? `H${x(index)} V${y(balance)}` : `M${x(index)} ${y(balance)}`).join(' ');
    const lowest = values.indexOf(low);
    return (
        <View style={styles.chart} accessible accessibilityLabel={`${chart.title}. Минимум ${formatMoney(low)} ${dateLabel(points[lowest].date)}. Максимум ${formatMoney(high)}.`}>
            <Text style={styles.itemTitle}>{chart.title}</Text>
            <Svg width="100%" height={90} viewBox="0 0 300 90" preserveAspectRatio="none">
                {low < 0 && high > 0 && <Line x1={6} x2={294} y1={y(0)} y2={y(0)} stroke={colors.muted} strokeDasharray="4 4" />}
                <Path d={path} fill="none" stroke={colors.info} strokeWidth={2.5} />
                <Circle cx={x(lowest)} cy={y(low)} r={4} fill={low < 0 ? colors.error : colors.info} />
            </Svg>
            <View style={styles.chartLabels}>
                <Text style={styles.muted}>{dateLabel(points[0].date)}</Text>
                <Text style={styles.muted}>{dateLabel(points.at(-1).date)}</Text>
            </View>
        </View>
    );
}

// Structured answer from the assistant; the server sends money already formatted.
export default function ChatCard({ card, onPrompt, onOpen }) {
    const styles = useStyles();
    const colors = useColors();
    const { toneColors, badgeBackgrounds, heroBackgrounds } = palette(colors);
    const heroTone = card.hero?.tone;
    return (
        <View style={styles.card}>
            {card.title ? <Text style={styles.title}>{card.title}</Text> : null}
            {card.hero ? (
                <View style={[styles.hero, heroBackgrounds[heroTone] && { backgroundColor: heroBackgrounds[heroTone] }]}>
                    <Text style={[styles.heroLabel, toneColors[heroTone] && { color: toneColors[heroTone] }]}>{card.hero.label}</Text>
                    <Text style={[styles.heroValue, toneColors[heroTone] && { color: toneColors[heroTone] }]}>{card.hero.value}</Text>
                </View>
            ) : null}
            {card.chart?.points?.length > 1 && <BalanceChart chart={card.chart} styles={styles} colors={colors} />}
            {(card.items ?? []).map((item, index) => (
                <View key={`${item.title}-${index}`}>
                    <View style={[styles.item, index > 0 && styles.divider]}>
                        <View style={styles.itemCopy}>
                            <Text style={styles.itemTitle}>{item.title}</Text>
                            {item.subtitle ? <Text style={styles.muted}>{item.subtitle}</Text> : null}
                            {item.badge ? (
                                <Text style={[styles.badge, { backgroundColor: badgeBackgrounds[item.badge.tone] ?? colors.bg,
                                    color: toneColors[item.badge.tone] ?? colors.muted }]}>{item.badge.text}</Text>
                            ) : null}
                        </View>
                        <View style={styles.itemSide}>
                            {item.amount ? <Text style={[styles.amount, toneColors[item.tone] && { color: toneColors[item.tone] }]}>{item.amount}</Text> : null}
                            {item.prompt ? <Button title={item.action ?? 'Выбрать'} kind="secondary" small onPress={() => onPrompt(item.prompt)} /> : null}
                        </View>
                    </View>
                    {item.bar > 0 && <View style={styles.barTrack}><View style={[styles.barFill, { width: `${100 * item.bar}%` }]} /></View>}
                </View>
            ))}
            {(card.rows ?? []).map((row) => (
                <View key={row.label} style={[styles.row, styles.divider]}>
                    <Text style={[styles.muted, styles.rowLabel]}>{row.label}</Text>
                    <Text style={[styles.rowValue, toneColors[row.tone] && { color: toneColors[row.tone] }]}>{row.value}</Text>
                </View>
            ))}
            {(card.notes ?? []).map((note) => (
                <Text key={note.text} style={[styles.note, { backgroundColor: badgeBackgrounds[note.tone] ?? colors.bg,
                    color: toneColors[note.tone] ?? colors.muted }]}>{note.text}</Text>
            ))}
            {card.choices?.length ? (
                <View style={styles.choices}>
                    {card.choices.map((choice) => (
                        <Button key={choice.prompt ?? choice.open} title={choice.label} kind="secondary" small
                            onPress={() => choice.open ? onOpen?.(choice.open) : onPrompt(choice.prompt)} />
                    ))}
                </View>
            ) : null}
        </View>
    );
}

const useStyles = themed((colors) => ({
    chart: { gap: 5 },
    chartLabels: { flexDirection: 'row', justifyContent: 'space-between' },
    barTrack: { height: 5, borderRadius: 4, backgroundColor: colors.infoBg, overflow: 'hidden' },
    barFill: { height: '100%', backgroundColor: colors.info, borderRadius: 4 },
    card: { ...glass(colors, 20), padding: 14, gap: 10, marginTop: 8 },
    title: { color: colors.muted, fontWeight: '700', fontSize: 14 },
    hero: { backgroundColor: colors.hero, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12 },
    heroLabel: { color: colors.heroMuted, fontSize: 13 },
    heroValue: { color: colors.lime, fontSize: 26, fontWeight: '800', letterSpacing: -0.5, marginTop: 2 },
    item: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingTop: 8 },
    divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    itemCopy: { flex: 1, minWidth: 0, gap: 2 },
    itemTitle: { color: colors.ink, fontWeight: '600', fontSize: 15 },
    muted: { color: colors.muted, fontSize: 13 },
    badge: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, fontSize: 12, fontWeight: '600', overflow: 'hidden', marginTop: 2 },
    itemSide: { alignItems: 'flex-end', gap: 6 },
    amount: { color: colors.ink, fontWeight: '700', fontSize: 15 },
    row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingTop: 8 },
    rowLabel: { flex: 1 },
    rowValue: { color: colors.ink, fontWeight: '700', fontSize: 14, textAlign: 'right' },
    note: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 13, overflow: 'hidden' },
    choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
}));

import { StyleSheet, Text, View } from 'react-native';
import { Button } from './ui';
import { glass, themed, useColors } from './theme';

const palette = (colors) => ({
    toneColors: { positive: colors.success, negative: colors.error, warning: colors.warning, info: colors.info },
    badgeBackgrounds: { warning: colors.warningBg, info: colors.infoBg },
    heroBackgrounds: { positive: colors.successBg, negative: colors.errorBg },
});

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
            {(card.items ?? []).map((item, index) => (
                <View key={`${item.title}-${index}`} style={[styles.item, index && styles.divider]}>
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

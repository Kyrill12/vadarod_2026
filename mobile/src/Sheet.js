import Feather from '@expo/vector-icons/Feather';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { themed, useColors } from './theme';

// A bottom sheet in the style of the payment confirmation. Without onClose it cannot be dismissed.
export function Sheet({ title, onClose, children }) {
    const styles = useStyles();
    const colors = useColors();
    return (
        <Modal transparent animationType="slide" visible onRequestClose={onClose ?? (() => {})}>
            <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
                <View style={styles.sheet}>
                    <View style={styles.head}>
                        <Text style={styles.title}>{title}</Text>
                        {onClose ? (
                            <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Закрыть"><Feather name="x" size={22} color={colors.ink} /></Pressable>
                        ) : null}
                    </View>
                    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">{children}</ScrollView>
                </View>
            </KeyboardAvoidingView>
        </Modal>
    );
}

export function Field({ label, hint, ...input }) {
    const styles = useStyles();
    const colors = useColors();
    return (
        <View style={styles.field}>
            <Text style={styles.label}>{label}</Text>
            <TextInput style={styles.input} placeholderTextColor={colors.muted} {...input} />
            {hint ? <Text style={styles.hint}>{hint}</Text> : null}
        </View>
    );
}

// One choice out of a few, as pills.
export function Choices({ options, value, onChange }) {
    const styles = useStyles();
    return (
        <View style={styles.choices}>
            {options.map(([key, label]) => (
                <Pressable key={key} onPress={() => onChange(key)} accessibilityRole="button" accessibilityState={{ selected: key === value }}
                    style={[styles.choice, key === value && styles.choiceActive]}>
                    <Text style={[styles.choiceText, key === value && styles.choiceTextActive]} numberOfLines={1}>{label}</Text>
                </Pressable>
            ))}
        </View>
    );
}

export function Detail({ label, value, selectable }) {
    const styles = useStyles();
    if (value == null || value === '') return null;
    return (
        <View style={styles.detail}>
            <Text style={styles.detailLabel}>{label}</Text>
            <Text style={styles.detailValue} selectable={selectable}>{value}</Text>
        </View>
    );
}

export const useSheetStyles = themed((colors) => ({
    backdrop: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' },
    sheet: { backgroundColor: colors.sheet, borderTopLeftRadius: 28, borderTopRightRadius: 28, maxHeight: '92%', paddingBottom: 24 },
    head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 18, paddingBottom: 8 },
    title: { fontSize: 18, fontWeight: '800', color: colors.ink, flexShrink: 1 },
    body: { paddingHorizontal: 18, gap: 12, paddingBottom: 12 },
    summary: { backgroundColor: colors.hero, borderRadius: 22, padding: 18, borderWidth: 1, borderColor: colors.heroBorder, gap: 4 },
    summaryAmount: { color: colors.heroInk, fontSize: 28, fontWeight: '800', letterSpacing: -0.5 },
    summaryText: { color: colors.heroMuted },
    field: { gap: 6 },
    label: { color: colors.muted, fontWeight: '600' },
    input: { backgroundColor: colors.field, borderWidth: 1, borderColor: colors.line, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12,
        fontSize: 16, color: colors.ink },
    hint: { color: colors.muted, fontSize: 13 },
    error: { color: colors.error, textAlign: 'center' },
    choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    choice: { borderRadius: 999, borderWidth: 1, borderColor: colors.surfaceBorder, backgroundColor: colors.surface, paddingHorizontal: 14, minHeight: 36,
        justifyContent: 'center', maxWidth: '100%' },
    choiceActive: { backgroundColor: colors.chipActive, borderColor: colors.chipActive },
    choiceText: { color: colors.ink, fontWeight: '600', fontSize: 13 },
    choiceTextActive: { color: colors.onChipActive },
    detail: { flexDirection: 'row', justifyContent: 'space-between', gap: 16, paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.line },
    detailLabel: { color: colors.muted, fontSize: 14 },
    detailValue: { color: colors.ink, fontSize: 14, fontWeight: '600', flexShrink: 1, textAlign: 'right' },
}));

const useStyles = useSheetStyles;

import Feather from '@expo/vector-icons/Feather';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { api, post } from './api';
import { formatMoney } from './format';
import { canSign, deviceIdentity, deviceName, signText } from './signing';
import { Button, colors } from './ui';

// The incoming SMS is simulated: the server returns its text and the sheet shows it like a phone notification.
function IncomingSms({ sms }) {
    return (
        <View style={styles.sms}>
            <View style={styles.smsHead}>
                <Feather name="message-square" size={14} color="#c9d3e3" />
                <Text style={styles.smsMeta}>SMS · {sms.to} · сейчас</Text>
            </View>
            <Text style={styles.smsText}>{sms.text}</Text>
        </View>
    );
}

function CodeInput({ value, onChange, onSubmit }) {
    return (
        <TextInput style={styles.code} value={value} onChangeText={(text) => onChange(text.replace(/\D/g, '').slice(0, 6))}
            placeholder="••••••" placeholderTextColor={colors.muted} keyboardType="number-pad" maxLength={6}
            textContentType="oneTimeCode" autoComplete="sms-otp" autoFocus onSubmitEditing={onSubmit} />
    );
}

// Confirms a draft either with a digital signature from this phone or with an SMS code; the server refuses anything else.
export default function ConfirmSheet({ order, accountId, onClose, onDone }) {
    const [challenge, setChallenge] = useState(null);
    const [signing, setSigning] = useState(false);
    const [step, setStep] = useState('choose');
    const [sms, setSms] = useState(null);
    const [code, setCode] = useState('');
    const [error, setError] = useState(null);
    const [busy, setBusy] = useState(false);

    const loadChallenge = async () => setChallenge(await post(`/api/orders/${order.id}/challenge`, { accountId }));

    useEffect(() => {
        let active = true;
        canSign().then((available) => active && setSigning(available));
        loadChallenge().catch((problem) => active && setError(problem.message));
        return () => { active = false; };
    }, [order.id]);

    async function run(task) {
        setBusy(true);
        setError(null);
        try {
            await task();
        } catch (problem) {
            setError(problem.message);
            // Every attempt spends the one-time challenge, so fetch a fresh one for the next try.
            if (step !== 'sms') loadChallenge().catch(() => {});
        } finally {
            setBusy(false);
        }
    }

    async function signAndConfirm() {
        const { signature, deviceId } = await signText(challenge.text);
        try {
            onDone(await post(`/api/orders/${order.id}/confirm`,
                { accountId, method: 'signature', deviceId, challengeId: challenge.challengeId, signature }));
        } catch (problem) {
            if (problem.code !== 'device_unknown') throw problem;
            await startBinding();
        }
    }

    async function startBinding() {
        const { deviceId, publicKey } = await deviceIdentity();
        const result = await post('/api/devices/register', { deviceId, publicKey, name: deviceName });
        setSms(result.sms);
        setCode('');
        setStep('bind');
    }

    const sign = () => run(async () => {
        const { deviceId } = await deviceIdentity();
        const { status } = await api(`/api/devices/${deviceId}`);
        if (status === 'active') await signAndConfirm();
        else await startBinding();
    });

    const bind = () => run(async () => {
        const { deviceId } = await deviceIdentity();
        await post('/api/devices/verify', { deviceId, code });
        setStep('choose');
        setSms(null);
        await signAndConfirm();
    });

    const requestSms = () => run(async () => {
        const result = await post(`/api/orders/${order.id}/sms`, { accountId });
        setSms(result.sms);
        setCode('');
        setStep('sms');
    });

    const confirmSms = () => run(async () => {
        onDone(await post(`/api/orders/${order.id}/confirm`, { accountId, method: 'sms', code }));
    });

    const signLabel = Platform.OS === 'ios' ? 'Подписать (Face ID или код телефона)' : 'Подписать отпечатком или кодом телефона';

    return (
        <Modal transparent animationType="slide" visible onRequestClose={onClose}>
            <View style={styles.backdrop}>
                <View style={styles.sheet}>
                    <View style={styles.head}>
                        <Text style={styles.title}>Подтверждение платежа</Text>
                        <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Закрыть"><Feather name="x" size={22} color={colors.ink} /></Pressable>
                    </View>
                    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
                        <View style={styles.summary}>
                            <Text style={styles.amount}>{formatMoney(order.amount_minor)}</Text>
                            <Text style={styles.payee}>{order.counterparty_name}{order.document_ref ? ` · ${order.document_ref}` : ''}</Text>
                        </View>

                        {step === 'choose' ? (
                            <>
                                <Text style={styles.label}>Что будет подписано</Text>
                                {challenge ? <Text style={styles.signed}>{challenge.text}</Text> : <ActivityIndicator color={colors.deep} />}
                                {signing ? (
                                    <>
                                        <Button title={signLabel} onPress={sign} disabled={!challenge || busy} />
                                        <Text style={styles.hint}>Подпись создаётся ключом, который хранится только на этом телефоне.</Text>
                                    </>
                                ) : (
                                    <Text style={styles.hint}>Цифровая подпись доступна в приложении на телефоне с Face ID, отпечатком или кодом-паролем.</Text>
                                )}
                                <Button title="Получить код по SMS" kind={signing ? 'secondary' : 'primary'} onPress={requestSms} disabled={busy} />
                            </>
                        ) : null}

                        {step === 'sms' || step === 'bind' ? (
                            <>
                                {sms ? <IncomingSms sms={sms} /> : null}
                                <Text style={styles.label}>{step === 'bind'
                                    ? `Привязка «${deviceName}» к подписи платежей: введите код из SMS`
                                    : 'Введите код из SMS'}</Text>
                                <CodeInput value={code} onChange={setCode} onSubmit={step === 'bind' ? bind : confirmSms} />
                                <Button title={step === 'bind' ? 'Привязать и подписать' : 'Подтвердить платёж'}
                                    onPress={step === 'bind' ? bind : confirmSms} disabled={code.length !== 6 || busy} />
                                <Button title="Отправить код ещё раз" kind="secondary" onPress={step === 'bind' ? () => run(startBinding) : requestSms} disabled={busy} />
                            </>
                        ) : null}

                        {error ? <Text style={styles.error}>{error}</Text> : null}
                    </ScrollView>
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(19, 30, 51, 0.45)', justifyContent: 'flex-end' },
    sheet: { backgroundColor: colors.bg, borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '92%', paddingBottom: 24 },
    head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 18, paddingBottom: 8 },
    title: { fontSize: 18, fontWeight: '800', color: colors.ink },
    body: { paddingHorizontal: 18, gap: 12, paddingBottom: 12 },
    summary: { backgroundColor: colors.deep, borderRadius: 16, padding: 16 },
    amount: { color: colors.white, fontSize: 28, fontWeight: '800', letterSpacing: -0.5 },
    payee: { color: '#c9d3e3', marginTop: 4 },
    label: { color: colors.muted, fontWeight: '600' },
    signed: { fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }), fontSize: 12, lineHeight: 18,
        color: colors.ink, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 12, padding: 12 },
    hint: { color: colors.muted, fontSize: 13, textAlign: 'center' },
    sms: { backgroundColor: '#1f2b40', borderRadius: 16, padding: 12, gap: 6 },
    smsHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    smsMeta: { color: '#c9d3e3', fontSize: 12 },
    smsText: { color: colors.white, fontSize: 15, lineHeight: 21 },
    code: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.line, borderRadius: 14, fontSize: 28, letterSpacing: 10,
        textAlign: 'center', paddingVertical: 12, color: colors.ink, fontWeight: '700' },
    error: { color: colors.error, textAlign: 'center' },
});

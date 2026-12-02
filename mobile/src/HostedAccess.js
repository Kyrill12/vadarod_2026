import { requireOptionalNativeModule } from 'expo';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, TextInput, View } from 'react-native';
import { api, setAccessToken } from './api';
import { themed, useColors } from './theme';
import { Button } from './ui';

const storageKey = 'finpilot.access';
const withStorage = async (action) => {
    if (requireOptionalNativeModule('ExpoSecureStore')) return action(await import('expo-secure-store'));
};

export default function HostedAccess({ children }) {
    const colors = useColors();
    const styles = useStyles();
    const [code, setCode] = useState('');
    const [busy, setBusy] = useState(false);
    const [ready, setReady] = useState(false);
    const [error, setError] = useState('');
    const pending = useRef(false);

    const connect = useCallback(async (token) => {
        if (!token || pending.current) return;
        pending.current = true;
        setBusy(true);
        setError('');
        setAccessToken(token);
        try {
            const data = await api('/api/dashboard');
            if (!data.company || !Array.isArray(data.accounts)) throw new Error('Сервер пока не готов.');
            await withStorage((store) => store.setItemAsync(storageKey, token)).catch(() => {});
            setReady(true);
        } catch (problem) {
            setAccessToken(undefined);
            if (problem.status === 401) {
                await withStorage((store) => store.deleteItemAsync(storageKey)).catch(() => {});
            }
            setError(problem.status === 401 ? 'Код доступа неверный.' : 'Сервер недоступен. Попробуйте ещё раз.');
        } finally {
            pending.current = false;
            setBusy(false);
        }
    }, []);

    useEffect(() => {
        let active = true;
        withStorage((store) => store.getItemAsync(storageKey)).then((saved) => {
            if (active && saved) {
                setCode((current) => current || saved);
                connect(saved);
            }
        }).catch(() => {});
        return () => { active = false; };
    }, [connect]);

    if (ready) return children;
    const submit = () => connect(code.trim());
    return (
        <View style={styles.screen}>
            <Text style={styles.title}>ФинПилот</Text>
            <Text style={styles.label}>Код доступа к демо</Text>
            <TextInput value={code} onChangeText={setCode} editable={!busy} secureTextEntry
                autoCapitalize="none" autoCorrect={false} returnKeyType="go" onSubmitEditing={submit}
                accessibilityLabel="Код доступа к демо" style={styles.input} />
            <Button title="Войти" onPress={submit} disabled={busy || !code.trim()} small={false} />
            {busy ? <ActivityIndicator accessibilityLabel="Подключение к серверу" color={colors.ink} /> : null}
            {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
        </View>
    );
}

const useStyles = themed((colors) => ({
    screen: { flex: 1, justifyContent: 'center', backgroundColor: colors.bg, padding: 28, gap: 14 },
    title: { color: colors.ink, fontSize: 32, fontWeight: '800' },
    label: { color: colors.ink, fontWeight: '600' },
    input: { minHeight: 52, borderWidth: 1, borderColor: colors.line, borderRadius: 12,
        paddingHorizontal: 14, color: colors.ink, backgroundColor: colors.field },
    error: { color: colors.error },
}));

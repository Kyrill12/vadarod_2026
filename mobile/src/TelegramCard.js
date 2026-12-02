import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, Text } from 'react-native';
import { api, post } from './api';
import { themed } from './theme';
import { Card } from './ui';

// Links a Telegram chat to the bot: the app opens t.me/<bot>?start=<one-time code>, and Start in Telegram finishes it.
// The card is hidden when the server runs without a bot token.
export default function TelegramCard() {
    const styles = useStyles();
    const [status, setStatus] = useState(null);
    const [note, setNote] = useState('');
    const waiting = useRef(null);

    useEffect(() => {
        let active = true;
        api('/api/telegram').then((result) => active && setStatus(result)).catch(() => {});
        return () => {
            active = false;
            clearInterval(waiting.current);
        };
    }, []);

    async function connect() {
        setNote('');
        try {
            const { link } = await post('/api/telegram/link');
            if (Platform.OS === 'web') globalThis.open(link, '_blank');
            else await Linking.openURL(link);
            setNote('Нажмите «Запустить» в Telegram — чат привяжется автоматически.');
            // Wait for the chat to appear, for as long as the one-time code is valid.
            const before = status?.linked ?? 0;
            const started = Date.now();
            clearInterval(waiting.current);
            waiting.current = setInterval(async () => {
                const next = await api('/api/telegram').catch(() => null);
                if (next?.linked > before || Date.now() - started > 10 * 60_000) {
                    clearInterval(waiting.current);
                    if (next) setStatus(next);
                    if (next?.linked > before) setNote('');
                }
            }, 4000);
        } catch (problem) {
            setNote(problem.message);
        }
    }

    if (!status?.enabled) return null;
    const linked = status.linked > 0;
    return (
        <Card title="Telegram" action={linked ? 'Ещё чат' : 'Подключить'} onAction={connect}>
            <Text style={styles.text}>
                {linked
                    ? `Подключено к @${status.bot}: платежи на одобрение, кассовые разрывы, налоги и необычные списания приходят в чат.`
                    : `Получайте платежи на одобрение и предупреждения в Telegram от @${status.bot}. Деньги не двигаются без вашего решения.`}
            </Text>
            {note ? <Text style={styles.note}>{note}</Text> : null}
        </Card>
    );
}

const useStyles = themed((colors) => ({
    text: { color: colors.ink, fontSize: 14, lineHeight: 20 },
    note: { color: colors.muted, fontSize: 13, marginTop: 6 },
}));

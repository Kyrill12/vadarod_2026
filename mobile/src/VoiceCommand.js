import Feather from '@expo/vector-icons/Feather';
import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { File } from 'expo-file-system';
import * as Speech from 'expo-speech';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { api, post } from './api';
import { themed, useColors } from './theme';

const recordingMs = 7000;

export default function VoiceCommand({ disabled, onSend }) {
    const styles = useStyles();
    const colors = useColors();
    const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
    const [phase, setPhase] = useState('idle');
    const [error, setError] = useState('');
    // The server's maintenance message while local speech recognition is not running.
    const [unavailable, setUnavailable] = useState('');
    const session = useRef(null);

    useEffect(() => {
        let active = true;
        api('/api/voice/status').then((status) => {
            if (active) setUnavailable(status.enabled === false ? status.message : '');
        }).catch(() => {});
        return () => { active = false; };
    }, []);

    useEffect(() => () => {
        const current = session.current;
        if (!current) return;
        session.current = null;
        clearTimeout(current.timer);
        if (current.phase === 'recording') {
            recorder.stop().catch(() => {}).finally(() => setAudioModeAsync({ allowsRecording: false }).catch(() => {}));
        }
    }, [recorder]);

    async function finish(current) {
        if (!current || session.current !== current || current.phase !== 'recording') return;
        current.phase = 'processing';
        clearTimeout(current.timer);
        setPhase('processing');
        try {
            try {
                await recorder.stop();
            } finally {
                await setAudioModeAsync({ allowsRecording: false });
            }
            if (session.current !== current) return;
            if (!recorder.uri) throw new Error('Аудиозапись не сохранилась. Попробуйте ещё раз.');
            let audio;
            try {
                audio = await new File(recorder.uri).base64();
            } catch {
                throw new Error('Не удалось прочитать запись с телефона. Запишите команду ещё раз.');
            }
            if (session.current !== current) return;
            if (!audio) throw new Error('Запись пустая. Запишите команду ещё раз.');
            const { message } = await post('/api/voice/transcribe', { audio });
            if (session.current !== current) return;
            const reply = await onSend(message, { voice: true });
            if (session.current !== current) return;
            if (!reply) throw new Error('Дождитесь ответа на предыдущий запрос и повторите команду.');
            Speech.speak(reply, { language: 'ru-RU' });
        } catch (problem) {
            if (session.current === current && problem.code === 'VOICE_MAINTENANCE') {
                setUnavailable(problem.message);
            } else if (session.current === current) {
                setError(problem.message);
                Speech.speak('Не удалось обработать голосовой запрос.', { language: 'ru-RU' });
            }
        } finally {
            if (session.current === current) {
                session.current = null;
                setPhase('idle');
            }
        }
    }

    async function start() {
        if (session.current || disabled) return;
        const current = { phase: 'starting' };
        session.current = current;
        setError('');
        setPhase('starting');
        try {
            // Checked on every press, so voice comes back as soon as recognition is running again.
            const status = await api('/api/voice/status');
            if (session.current !== current) return;
            setUnavailable(status.enabled === false ? status.message : '');
            if (status.enabled === false) {
                session.current = null;
                setPhase('idle');
                return;
            }
            const permission = await AudioModule.requestRecordingPermissionsAsync();
            if (session.current !== current) return;
            if (!permission.granted) throw new Error('Разрешите доступ к микрофону в настройках устройства.');
            await Speech.stop();
            if (session.current !== current) return;
            await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
            if (session.current === current) await recorder.prepareToRecordAsync();
            if (session.current !== current) {
                await setAudioModeAsync({ allowsRecording: false });
                return;
            }
            recorder.record();
            current.phase = 'recording';
            setPhase('recording');
            current.timer = setTimeout(() => finish(current), recordingMs);
        } catch (problem) {
            await setAudioModeAsync({ allowsRecording: false }).catch(() => {});
            if (session.current === current) {
                session.current = null;
                setError(problem.message);
                setPhase('idle');
            }
        }
    }

    const recording = phase === 'recording';
    const locked = !recording && (disabled || phase !== 'idle');
    const off = Boolean(unavailable) && phase === 'idle';
    const label = off ? 'Голосовой ввод недоступен' : { idle: 'Голосовая команда', starting: 'Проверяю связь…',
        recording: 'Говорите · до 7 секунд', processing: 'Распознаю команду…' }[phase];
    return (
        <View style={styles.area}>
            {/* Under maintenance the button stays pressable: a press checks again whether voice is back. */}
            <Pressable accessibilityRole="button"
                accessibilityLabel={recording ? 'Завершить запись' : label}
                accessibilityHint={recording ? 'Отправляет запись для распознавания'
                    : off ? 'Проверяет, заработал ли голосовой ввод' : 'Записывает и отправляет короткую команду'}
                disabled={locked} onPress={recording ? () => finish(session.current) : start}
                style={[styles.button, recording && styles.recording, (locked || off) && styles.locked]}>
                <Feather name={recording ? 'square' : off ? 'mic-off' : 'mic'} size={22} color={recording ? colors.heroInk : colors.onLime} />
                <Text style={[styles.label, recording && styles.recordingLabel]}>{label}</Text>
            </Pressable>
            {off ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{unavailable}</Text> : null}
            {error && !off ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
        </View>
    );
}

const useStyles = themed((colors) => ({
    area: { paddingHorizontal: 16, paddingBottom: 8, gap: 4 },
    button: { minHeight: 52, borderRadius: 999, backgroundColor: colors.lime, flexDirection: 'row',
        gap: 10, alignItems: 'center', justifyContent: 'center' },
    label: { color: colors.onLime, fontWeight: '700' },
    recording: { backgroundColor: colors.hero },
    recordingLabel: { color: colors.heroInk },
    locked: { opacity: 0.55 },
    error: { color: colors.error },
    notice: { color: colors.warning, textAlign: 'center' },
}));

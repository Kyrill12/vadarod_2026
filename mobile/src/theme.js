import { createContext, useContext, useMemo, useState } from 'react';
import { StyleSheet, useColorScheme, View } from 'react-native';
import Svg, { Defs, Ellipse, RadialGradient, Stop } from 'react-native-svg';

// Lime glass (design variant C). The light and dark palettes share token names; the phone's appearance setting picks one.
const shared = { white: '#ffffff', lime: '#c9f477', heroInk: '#ffffff', heroMuted: '#c4cfe0', heroLime: '#dff7b8', heroError: '#ffb4ab' };

export const palettes = {
    light: {
        ...shared, scheme: 'light',
        bg: '#f2f5ec', ink: '#131e33', muted: '#3f4d63', line: 'rgba(19,30,51,0.09)',
        surface: 'rgba(255,255,255,0.6)', surfaceBorder: 'rgba(255,255,255,0.9)', field: '#ffffff', sheet: '#f2f5ec',
        hero: 'rgba(19,30,51,0.86)', heroBorder: 'rgba(255,255,255,0.22)', heroInset: 'rgba(201,244,119,0.16)', heroInsetBorder: 'rgba(201,244,119,0.35)',
        onLime: '#131e33', onAccent: '#ffffff', avatar: 'rgba(19,30,51,0.06)', chipActive: 'rgba(19,30,51,0.86)', onChipActive: '#ffffff',
        bar: 'rgba(19,30,51,0.8)', barBorder: 'rgba(255,255,255,0.2)', barInactive: '#d5ddea',
        shadow: '#131e33', overlay: 'rgba(19,30,51,0.45)',
        success: '#136445', successBg: '#e6f5ec', warning: '#81430c', warningBg: '#fff4e5', error: '#b42318', errorBg: '#fdecea',
        info: '#2b4f86', infoBg: '#e8f0fb', due: '#d97706', expected: '#2563eb', booked: '#136445', planned: '#6d4fd6', plannedBg: '#efeafd',
        blobs: [['rgb(201,244,119)', 1], ['rgb(19,30,51)', 0.3], ['rgb(170,230,90)', 0.7]],
    },
    dark: {
        ...shared, scheme: 'dark',
        bg: '#0b1222', ink: '#f2f5ec', muted: '#aeb9cc', line: 'rgba(255,255,255,0.1)',
        surface: 'rgba(255,255,255,0.07)', surfaceBorder: 'rgba(255,255,255,0.14)', field: '#18233a', sheet: '#111a2d',
        hero: 'rgba(28,42,68,0.82)', heroBorder: 'rgba(201,244,119,0.28)', heroInset: 'rgba(201,244,119,0.12)', heroInsetBorder: 'rgba(201,244,119,0.32)',
        onLime: '#0b1222', onAccent: '#0b1222', avatar: 'rgba(255,255,255,0.08)', chipActive: '#c9f477', onChipActive: '#0b1222',
        bar: 'rgba(28,42,68,0.88)', barBorder: 'rgba(255,255,255,0.16)', barInactive: '#c4cfe0',
        shadow: '#000000', overlay: 'rgba(0,0,0,0.6)',
        success: '#7fdca4', successBg: 'rgba(127,220,164,0.14)', warning: '#f5b86a', warningBg: 'rgba(245,184,106,0.14)',
        error: '#ff8a80', errorBg: 'rgba(255,138,128,0.14)', info: '#9cc0ff', infoBg: 'rgba(107,155,255,0.15)',
        due: '#f5a524', expected: '#6b9bff', booked: '#4ade80', planned: '#a78bfa', plannedBg: 'rgba(167,139,250,0.16)',
        blobs: [['rgb(201,244,119)', 0.42], ['rgb(76,120,255)', 0.38], ['rgb(170,230,90)', 0.3]],
    },
};

const schemeOf = (value) => (value === 'dark' ? 'dark' : 'light');

// The app follows the phone's appearance until the user picks a theme with the header button.
const ThemeChoice = createContext({ chosen: null, choose: () => {} });

export function ThemeProvider({ children }) {
    const [chosen, choose] = useState(null);
    const value = useMemo(() => ({ chosen, choose }), [chosen]);
    return <ThemeChoice.Provider value={value}>{children}</ThemeChoice.Provider>;
}

function useScheme() {
    const system = schemeOf(useColorScheme());
    return useContext(ThemeChoice).chosen ?? system;
}

// Switches to the other theme; the choice lasts until the app restarts.
export function useThemeToggle() {
    const scheme = useScheme();
    const { choose } = useContext(ThemeChoice);
    return { scheme, toggle: () => choose(scheme === 'dark' ? 'light' : 'dark') };
}

export function useColors() {
    return palettes[useScheme()];
}

// Styles are built once per palette, so a component reads them with a hook instead of a module-level StyleSheet.
export function themed(build) {
    const cache = {};
    return function useStyles() {
        const scheme = useScheme();
        cache[scheme] ??= StyleSheet.create(build(palettes[scheme]));
        return cache[scheme];
    };
}

// Glass panels: translucent fill, a light rim and a soft shadow over the coloured backdrop.
export const glass = (c, radius = 22) => ({
    backgroundColor: c.surface, borderRadius: radius, borderWidth: 1, borderColor: c.surfaceBorder,
    shadowColor: c.shadow, shadowOpacity: c.scheme === 'dark' ? 0.3 : 0.08, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 0,
});

const spots = [
    { cx: '50%', cy: '4%', rx: '70%', ry: '26%' },
    { cx: '105%', cy: '52%', rx: '48%', ry: '22%' },
    { cx: '10%', cy: '98%', rx: '52%', ry: '24%' },
];

// The soft colour spots the glass sits on.
export function Backdrop() {
    const c = useColors();
    return (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
            <Svg width="100%" height="100%">
                <Defs>
                    {c.blobs.map(([color, opacity], index) => (
                        <RadialGradient key={index} id={`spot${index}`} cx="50%" cy="50%" r="50%">
                            <Stop offset="0" stopColor={color} stopOpacity={opacity} />
                            <Stop offset="1" stopColor={color} stopOpacity={0} />
                        </RadialGradient>
                    ))}
                </Defs>
                {spots.map((spot, index) => <Ellipse key={index} {...spot} fill={`url(#spot${index})`} />)}
            </Svg>
        </View>
    );
}

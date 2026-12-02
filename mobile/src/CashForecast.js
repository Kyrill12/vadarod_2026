import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';
import { dateLabel, formatMoney, monthTitle } from './format';
import { themed, useColors } from './theme';
import { Button, Card } from './ui';

const height = 172;
const padding = 10;

export default function CashForecast({ forecast }) {
    const [daily, setDaily] = useState(true);
    const [smooth, setSmooth] = useState(false);
    const [selected, setSelected] = useState(null);
    const [width, setWidth] = useState(0);
    const styles = useStyles();
    const colors = useColors();
    if (!forecast) return null;

    const points = daily ? forecast.daily : forecast.months;
    const values = points.flatMap((point) => daily ? [point.balance] : [point.incoming, point.outgoing, point.balance]);
    const dataMin = Math.min(...values);
    const dataMax = Math.max(...values);
    const range = dataMax - dataMin;
    const zoom = daily && dataMin > 0 && range * 2 < dataMin;
    const margin = Math.max(100, Math.round(range * 0.12));
    const min = zoom ? Math.max(0, dataMin - margin) : Math.min(0, dataMin);
    const max = zoom ? dataMax + margin : Math.max(0, dataMax);
    const y = (value) => padding + (max - value) * (height - 2 * padding) / (max - min || 1);
    const step = width / points.length;
    const x = (index) => (index + 0.5) * step;
    const zero = y(0);
    const base = y(min);
    const line = points.map((point, index) => {
        const level = y(point.balance);
        if (!index) return `M${x(index)},${level}`;
        if (!daily) return `L${x(index)},${level}`;
        if (!smooth) return `H${x(index)} V${level}`;
        // Keep both control points between the adjacent balances so the curve cannot introduce a new minimum.
        const midpoint = (x(index - 1) + x(index)) / 2;
        return `C${midpoint},${y(points[index - 1].balance)} ${midpoint},${level} ${x(index)},${level}`;
    }).join(' ');
    const lowIndex = daily ? points.findIndex((point) => point.date === forecast.low.date) : -1;
    const activeIndex = points.findIndex((point) => point.date === selected);
    const current = points[activeIndex];
    const barWidth = step * 0.29;
    const labels = daily
        ? [0, Math.floor(points.length / 2), points.length - 1].map((index) => dateLabel(points[index].date))
        : [0, 5, 11].map((index) => monthTitle(points[index].date));

    function changeMode(value) {
        setDaily(value);
        setSelected(null);
    }

    return (
        <Card title="Прогноз денег">
            <View style={styles.modes}>
                <Button small title="12 месяцев" kind={daily ? 'secondary' : 'primary'} onPress={() => changeMode(false)} />
                <Button small title="90 дней" kind={daily ? 'primary' : 'secondary'} onPress={() => changeMode(true)} />
            </View>
            {daily && (
                <View style={styles.modes}>
                    <Button small title="Ступеньки" kind={smooth ? 'secondary' : 'primary'} onPress={() => setSmooth(false)} />
                    <Button small title="Плавная" kind={smooth ? 'primary' : 'secondary'} onPress={() => setSmooth(true)} />
                </View>
            )}
            {daily && (
                <View style={styles.labels}>
                    <Text style={styles.caption}>Шкала</Text>
                    <Text style={styles.caption}>{formatMoney(min)} — {formatMoney(max)}</Text>
                </View>
            )}
            <View style={styles.plot} onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
                {width > 0 && (
                    <Svg width={width} height={height} pointerEvents="none">
                        {daily ? (
                            <>
                                <Path d={`${line} L${x(points.length - 1)},${base} L${x(0)},${base} Z`}
                                    fill={colors.success} fillOpacity={0.14} />
                                {!zoom && <Line x1={0} x2={width} y1={zero} y2={zero} stroke={colors.error} strokeDasharray="5 4" />}
                            </>
                        ) : points.map((point, index) => (
                            <MonthBars key={point.date} point={point} x={x(index)} y={y} zero={zero} width={barWidth} colors={colors} />
                        ))}
                        {current && <Line x1={x(activeIndex)} x2={x(activeIndex)} y1={0} y2={height} stroke={colors.muted} strokeOpacity={0.45} />}
                        <Path d={line} fill="none" stroke={colors.success} strokeWidth={2.5} />
                        {lowIndex >= 0 && <Circle cx={x(lowIndex)} cy={y(forecast.low.balance)} r={4.5} fill={colors.due} />}
                    </Svg>
                )}
                <View style={styles.targets}>
                    {points.map((point) => (
                        <Pressable key={point.date} style={styles.target} onPress={() => setSelected(point.date)}
                            onHoverIn={() => setSelected(point.date)} onFocus={() => setSelected(point.date)}
                            accessibilityRole="button" accessible={!daily}
                            accessibilityLabel={daily ? dateLabel(point.date) : monthTitle(point.date)} />
                    ))}
                </View>
            </View>
            <View style={styles.labels}>
                {labels.map((label) => <Text style={styles.caption} key={label}>{label}</Text>)}
            </View>
            <Text style={styles.caption}>
                {daily
                    ? (zoom ? '0 BYN ниже шкалы' : 'Красный пунктир — 0 BYN')
                    : 'Бирюзовый — поступления · серый — списания · зелёный — остаток'}
            </Text>
            {daily && <Text style={styles.low}>Минимум · {formatMoney(forecast.low.balance)} · {dateLabel(forecast.low.date)}</Text>}
            {daily && range === 0 && <Text style={styles.caption}>По имеющимся данным остаток за этот период не меняется.</Text>}
            {current && (
                <View style={styles.detail}>
                    <Text style={styles.heading}>{daily ? dateLabel(current.date) : monthTitle(current.date)}</Text>
                    <Text style={styles.caption}>Поступления · {formatMoney(current.incoming)}</Text>
                    <Text style={styles.caption}>Списания · {formatMoney(current.outgoing)}</Text>
                    <Text style={styles.heading}>Остаток · {formatMoney(current.balance)}</Text>
                    {Object.entries(current.sources).map(([source, amount]) => (
                        <Text key={source} style={styles.caption}>{source} · {formatMoney(amount)}</Text>
                    ))}
                </View>
            )}
            <Text style={styles.caption}>Доступный остаток, выписка и плановые платежи. Налог взят из счетов к оплате.</Text>
        </Card>
    );
}

function MonthBars({ point, x, y, zero, width, colors }) {
    return (
        <>
            <Rect x={x - width - 1} y={y(point.incoming)} width={width} height={zero - y(point.incoming)} fill={colors.scheme === 'dark' ? '#5eead4' : '#0f9f92'} />
            <Rect x={x + 1} y={y(point.outgoing)} width={width} height={zero - y(point.outgoing)} fill={colors.muted} fillOpacity={0.55} />
        </>
    );
}

const useStyles = themed((colors) => ({
    modes: { flexDirection: 'row', gap: 8, marginBottom: 8 },
    plot: { height, position: 'relative' },
    targets: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, flexDirection: 'row' },
    target: { flex: 1 },
    labels: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
    caption: { color: colors.muted, fontSize: 12, marginTop: 4 },
    low: { color: colors.warning, fontSize: 13, fontWeight: '700', marginTop: 8 },
    heading: { color: colors.ink, fontSize: 14, fontWeight: '700' },
    detail: { marginTop: 8, marginBottom: 4, padding: 10, borderRadius: 10, backgroundColor: colors.field },
}));

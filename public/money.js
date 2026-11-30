const format = (minimumFractionDigits) => new Intl.NumberFormat('ru-BY', {
    style: 'currency',
    currency: 'BYN',
    currencyDisplay: 'code',
    minimumFractionDigits,
    maximumFractionDigits: 2,
});

const wholeRubles = format(0);
const rublesWithKopecks = format(2);

export function formatMoney(minor) {
    return (minor % 100 === 0 ? wholeRubles : rublesWithKopecks).format(minor / 100);
}

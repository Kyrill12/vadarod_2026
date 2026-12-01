export const paymentCommand = /^(?:(?:пожалуйста|теперь|еще)[, ]+)*(?:подготовь(?:те)?\s+платеж|оплати(?:те)?|погаси(?:те)?|переведи(?:те)?|заплати(?:те)?|отправь(?:те)?)\s+([\s\S]+)$/u;
export const forecastCommand = /^(?:(?:а\s+)?что\s*(?:(?:будет|произойдет|случится)\s*)?,?\s*если|а\s+если|хватит\s+ли[^?]*?[,\s]если|спрогноз|прогноз|симуляци[юя]|смоделируй|перепланир)/u;

const readCommand = /^(?:(?:еще|пожалуйста|теперь)\s+)*(?:покажи|расскажи|найди|выведи|проверь|скажи|посчитай|подсчитай|подготовь|сделай|сколько|каки[ейх]|какой|кто|что\s+оплатить|повтори|объясни|почему)(?![а-я])/u;
const readTopic = /^(?:баланс|остаток|свободн[а-я]*\s+(?:деньг|средств)|выписк|истори[яю]|операци[яию]|транзакци|движени[ея]\s+средств|счета\s+к\s+оплате|обязательств|ожидаем[а-я]*\s+поступлени|поступлени|итоги|сводк|расходы|оборот|регулярн[а-я]*\s+(?:платеж|расход)|платежн[а-я]*\s+календар)/u;
const paymentTarget = /^(?:(?:счет[ау]?\s+)?[a-z][a-z\d]*(?:-[a-z\d]+)+(?=$|[\s.,!?])|(?:аренд|зарплат|поставщик|логистик|налог)|за\s+мук|\d[\d\s,.]*\s*(?:byn|br|руб|тыс))/u;
const conditional = /^(?:если|когда|при\s+условии|только\s+если)\s/u;
const separators = /«[^»]*»|"[^"]*"|“[^”]*”|[;!?\r\n]+|\.(?=\s|$)|,(?!\d)|(?<![а-яa-z\d])(?:а\s+(?:затем|потом|также|еще)|затем|потом|также|и)(?![а-яa-z\d])/gu;
const continuation = /^(?:(?:и|а\s+(?:затем|потом|также|еще)|затем|потом|также)\s+)+/u;

export function splitCommands(text) {
    const parts = [];
    let start = 0;
    let carriedPayment = false;
    let conditionalPayment = false;

    for (const match of text.matchAll(separators)) {
        const [separator] = match;
        if (/^[«"“]/u.test(separator)) continue;
        const before = text.slice(start, match.index).trim();
        const end = match.index + separator.length;
        const after = text.slice(end).trimStart().replace(continuation, '');
        if (!before || !after) continue;

        const payment = paymentCommand.test(before) || carriedPayment;
        const hypothetical = forecastCommand.test(before);
        const nextPayment = paymentCommand.test(after);
        const nextCommand = nextPayment || forecastCommand.test(after) || readCommand.test(after) || (!hypothetical && readTopic.test(after));
        const boundary = /^[;!?\r\n]$/u.test(separator[0]) ||
            (separator === '.' && (nextCommand || !/(?:тыс|руб|бел)$/u.test(before)));
        const inherit = !nextCommand && payment && !boundary && separator !== '.' &&
            !/\sили\s/u.test(before) && paymentTarget.test(after);
        if (!boundary && !nextCommand && !inherit) continue;

        conditionalPayment ||= conditional.test(before) || (!hypothetical && /(?:,\s*|\sи\s+)(?:если|при условии)\s/u.test(before));
        if (conditionalPayment && !boundary && (nextPayment || inherit)) continue;
        parts.push(carriedPayment ? `оплати ${before}` : before);
        start = text.length - after.length;
        carriedPayment = inherit;
        if (boundary) conditionalPayment = false;
    }

    const last = text.slice(start).trim();
    if (last) parts.push(carriedPayment ? `оплати ${last}` : last);
    return parts;
}

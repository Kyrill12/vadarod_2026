export const riskAgent = {
    check(bank, draft) {
        return bank.inspect(draft);
    },
    assessForecast({ startDate, openingBalanceMinor, events }, reserveMinor) {
        let minimumBalanceMinor = openingBalanceMinor;
        let minimumDate = startDate;
        let reserveBreachDate = openingBalanceMinor < reserveMinor ? startDate : null;
        let cashGapDate = openingBalanceMinor < 0 ? startDate : null;
        for (const { date, balanceMinor } of events) {
            if (balanceMinor < minimumBalanceMinor) {
                minimumBalanceMinor = balanceMinor;
                minimumDate = date;
            }
            if (balanceMinor < reserveMinor) reserveBreachDate ??= date;
            if (balanceMinor < 0) cashGapDate ??= date;
        }
        return {
            minimumBalanceMinor, minimumDate, reserveBreachDate, cashGapDate,
            keepsReserve: reserveBreachDate === null,
            reserveShortfallMinor: Math.max(0, reserveMinor - minimumBalanceMinor),
            cashGapMinor: Math.max(0, -minimumBalanceMinor),
        };
    },
};

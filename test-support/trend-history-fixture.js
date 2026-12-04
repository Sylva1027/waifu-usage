const million = 1_000_000;
const dayMs = 86_400_000;
const samples = [
  62, 114, 139, 167, 191, 212, 225, 238, 256, 271, 284, 295, 308, 319, 330, 341, 352, 363, 374, 386, 392, 398, 412,
  428, 445, 461, 474, 492, 541, 623,
];
const lastSevenTotals = [765, 765, 765, 765, 765, 765.1, 679.78];

export const TREND_AS_OF = "2026-12-03T11:59:59.999Z";
export const TREND_TOTAL = 478_870_000;
export const TREND_HISTORY = {
  asOf: TREND_AS_OF,
  timeZone: "UTC",
  days: samples.map((sample, index) => ({
    day: new Date(Date.parse(TREND_AS_OF) - (samples.length - index) * dayMs).toISOString().slice(0, 10),
    atCutoff: sample * million,
    dayTotal: Math.round((lastSevenTotals[index - (samples.length - lastSevenTotals.length)] ?? sample) * million),
    evidence: "observed",
  })),
};

export const TREND_EVENTS = [
  ...TREND_HISTORY.days.flatMap(({ day, atCutoff, dayTotal }) => [
    { timestamp: `${day}T11:59:59.999Z`, total: atCutoff },
    ...(dayTotal === atCutoff ? [] : [{ timestamp: `${day}T12:00:00.000Z`, total: dayTotal - atCutoff }]),
  ]),
  { timestamp: "2026-12-03T08:15:00.000Z", total: TREND_TOTAL },
];

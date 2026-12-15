import { createCostEstimateAccumulator } from "../pricing.js";
import { createTimelineAccumulator } from "../../public/waifu-timeline.js";
import { createRangeStatistics } from "./range-statistics.js";

const tableNames = (prefix) => ({
  STATE: `${prefix}_state`,
  CHECKPOINTS: `${prefix}_checkpoints`,
  MEMBERS: `${prefix}_members`,
  DIRTY: `${prefix}_dirty`,
  FORMAT_TABLE: `${prefix}_format`,
});
const hot = tableNames("usage_all_summary");
const history = tableNames("usage_history_all_summary");
export const WAIFU_ALL_SUMMARY_TABLE_NAMES = Object.freeze(Object.values(hot));
export const WAIFU_HISTORY_ALL_SUMMARY_TABLE_NAMES = Object.freeze(Object.values(history));

/** Pass as options.extension to the shared schema/build/read/dirty functions. */
export function createWaifuAllSummaryExtension(pricing) {
  return {
    format: 4,
    stateVersion: 1,
    tables: { hot, history },
    modelName: pricing.modelName,
    createProjection(options, saved, timelineOptions) {
      if (saved && !saved.cost) throw new TypeError("Invalid stored all-summary cost state");
      if (options.rangeAliases && saved && !Object.hasOwn(saved, "statistics"))
        throw new TypeError("Missing all-summary statistics");
      const statistics = options.rangeAliases
        ? createRangeStatistics(options.range.calendarZone, saved?.statistics, true, saved?.aggregate)
        : null;
      const cost = createCostEstimateAccumulator({ modelName: pricing.costModelName, state: saved?.cost });
      const timeline = createTimelineAccumulator(options.range, options.bucket, {
        ...timelineOptions,
        pricingModels: options.pricingModels,
      });
      return {
        add(event) {
          const estimate = pricing.estimate(event);
          cost.add(event, estimate);
          timeline.add(event, estimate);
          statistics?.add(event);
        },
        snapshot: () => ({
          cost: cost.snapshot(),
          timeline: timeline.snapshot(),
          ...(options.rangeAliases ? { statistics: statistics?.snapshot() ?? null } : {}),
        }),
        result: () => ({
          costEstimate: cost.result(),
          timeline: timeline.result(options.range),
          timelineError: null,
          ...statistics?.result(options.rangeAliases(), options.readDetails),
        }),
      };
    },
  };
}

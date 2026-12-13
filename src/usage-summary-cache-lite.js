import { liteStorageOptions } from "./lite-storage.js";
import { UsageSummaryCache as CommonSummaryCache } from "./usage-summary-cache-core.js";
export class UsageSummaryCache extends CommonSummaryCache {
  constructor(options = {}) {
    super(liteStorageOptions(options));
  }
}

export {
  refreshSummaryClock,
  summaryCacheKey,
  publishedSummarySource,
} from "./usage-summary-cache-core.js";

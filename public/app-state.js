import { createDashboardState } from "./usage-dashboard-state.js";
export const state = {
  ...createDashboardState(),
  theme: "light",
  pricingCatalog: null,
  usdToCnyRate: 6.72,
  costScaleTarget: "USD",
  pricingSearch: "",
  pricingProvider: null,
  pricingMissing: false,
  pricingSeenModels: new Set(),
  restoreAutomaticExchangeRate: false,
  modelPricingDraft: null,
};

import { loadServiceTierEvidence } from "../service-tier-evidence.js";

export function createWaifuEventDecorator(homes = []) {
  const evidence = loadServiceTierEvidence(homes.filter((home) => home.kind !== "antigravity"));
  return (event) => {
    if (!["hermes", "omp", "antigravity"].includes(event.sourceKind)) {
      event.serviceTier = evidence.resolve(
        event.sessionId,
        event.timestampMs ?? Date.parse(event.timestamp),
        event.serviceTier,
      );
    }
  };
}

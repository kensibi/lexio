export type Plan = "free" | "pro" | "team" | "enterprise";

export interface PlanLimits {
  apiRequestsPerMinute: number;
  apiRequestsPerDay: number;
  monthlyTokenLimit: number;
  concurrentComparisons: number;
  platformInvocationsPerMonth: number;
  modelsPerComparison: number; // max model IDs allowed per comparison/run-tests call
}

export const PLAN_DEFAULTS: Record<Plan, PlanLimits> = {
  free: {
    apiRequestsPerMinute: 10,
    apiRequestsPerDay: 200,
    monthlyTokenLimit: 500_000,
    concurrentComparisons: 2,
    platformInvocationsPerMonth: 50,
    modelsPerComparison: 2,
  },
  pro: {
    apiRequestsPerMinute: 60,
    apiRequestsPerDay: 5_000,
    monthlyTokenLimit: 5_000_000,
    concurrentComparisons: 10,
    platformInvocationsPerMonth: 1_000,
    modelsPerComparison: 5,
  },
  team: {
    apiRequestsPerMinute: 300,
    apiRequestsPerDay: 50_000,
    monthlyTokenLimit: 50_000_000,
    concurrentComparisons: 50,
    platformInvocationsPerMonth: 20_000,
    modelsPerComparison: 99, // effectively unlimited per PRD
  },
  enterprise: {
    apiRequestsPerMinute: 1_000,
    apiRequestsPerDay: 500_000,
    monthlyTokenLimit: 500_000_000,
    concurrentComparisons: 200,
    platformInvocationsPerMonth: 500_000,
    modelsPerComparison: 99,
  },
};

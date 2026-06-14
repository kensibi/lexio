export { LexioClient } from './client.js';
export type {
  LexioClientOptions,
  EntitlementStatus,
  PromptResult,
  GetPromptOptions,
  PromptEntry,
  RunTestsConfig,
  TestRunResult,
  TestResult,
  EvaluatorScore,
  WaitForResultOptions,
  ComparisonResponse,
  PromptMetadata,
  PaginatedList,
  ListPromptsOptions,
} from './types.js';
export {
  LexioError,
  LexioAuthenticationError,
  LexioRateLimitError,
  LexioQuotaExceededError,
  LexioPromptNotFoundError,
  LexioVariableInterpolationError,
  LexioNetworkError,
  LexioEntitlementError,
} from './errors.js';

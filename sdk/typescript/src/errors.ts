export class LexioError extends Error {
  constructor(message: string, public readonly status?: number) {
    super(message);
    this.name = 'LexioError';
  }
}

export class LexioAuthenticationError extends LexioError {
  constructor(message = 'Invalid or missing API key') {
    super(message, 401);
    this.name = 'LexioAuthenticationError';
  }
}

export class LexioRateLimitError extends LexioError {
  constructor(
    public readonly retryAfterMs: number,
    message = 'Rate limit exceeded after all retries',
  ) {
    super(message, 429);
    this.name = 'LexioRateLimitError';
  }
}

export class LexioQuotaExceededError extends LexioError {
  constructor(
    message = 'Monthly token quota exceeded',
    // deno-lint-ignore no-explicit-any
    public readonly entitlement?: any,
  ) {
    super(message, 402);
    this.name = 'LexioQuotaExceededError';
  }
}

export class LexioPromptNotFoundError extends LexioError {
  constructor(slug: string) {
    super(`Prompt not found: ${slug}`, 404);
    this.name = 'LexioPromptNotFoundError';
  }
}

export class LexioVariableInterpolationError extends LexioError {
  constructor(missing: string[]) {
    super(`Missing required template variables: ${missing.join(', ')}`);
    this.name = 'LexioVariableInterpolationError';
  }
}

export class LexioNetworkError extends LexioError {
  constructor(message: string) {
    super(message);
    this.name = 'LexioNetworkError';
  }
}

export class LexioEntitlementError extends LexioError {
  constructor(message: string) {
    super(message, 403);
    this.name = 'LexioEntitlementError';
  }
}

/** 409: the request was understood but conflicts with the current state
 *  (`stale_expected_version`: someone else changed what is live; `no_rollback_target`). */
export class LexioConflictError extends LexioError {
  constructor(
    public readonly code: string,
    public readonly currentVersion?: number,
  ) {
    super(
      currentVersion !== undefined ? `${code} (live version is ${currentVersion})` : code,
      409,
    );
    this.name = 'LexioConflictError';
  }
}

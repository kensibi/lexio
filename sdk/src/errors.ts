export class LexioError extends Error {
  constructor(message: string) {
    super(message);
    this.name = this.constructor.name;
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, this.constructor);
    }
  }
}

export class LexioAuthenticationError extends LexioError {
  readonly statusCode = 401;
  constructor(
    message = 'Authentication failed. Verify your API key is correct and has the required scopes.',
  ) {
    super(message);
  }
}

export class LexioRateLimitError extends LexioError {
  readonly statusCode = 429;
  readonly retryAfterMs?: number;
  constructor(message = 'Rate limit exceeded after all retries.', retryAfterMs?: number) {
    super(message);
    this.retryAfterMs = retryAfterMs;
  }
}

export class LexioPromptNotFoundError extends LexioError {
  readonly statusCode = 404;
  readonly slug: string;
  constructor(slug: string) {
    super(
      `Prompt not found: "${slug}". Check that the slug is correct and the prompt has a stable version.`,
    );
    this.slug = slug;
  }
}

export class LexioVariableInterpolationError extends LexioError {
  readonly missingVariables: string[];
  constructor(missingVariables: string[]) {
    super(`Missing required prompt variables: ${missingVariables.join(', ')}`);
    this.missingVariables = missingVariables;
  }
}

export class LexioNetworkError extends LexioError {
  readonly cause?: Error;
  constructor(message: string, cause?: Error) {
    super(message);
    this.cause = cause;
  }
}

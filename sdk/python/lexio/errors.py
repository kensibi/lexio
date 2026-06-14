class LexioError(Exception):
    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


class LexioAuthenticationError(LexioError):
    def __init__(self, message: str = "Invalid or missing API key"):
        super().__init__(message, 401)


class LexioRateLimitError(LexioError):
    def __init__(self, retry_after_ms: int = 0, message: str = "Rate limit exceeded after all retries"):
        super().__init__(message, 429)
        self.retry_after_ms = retry_after_ms


class LexioQuotaExceededError(LexioError):
    def __init__(self, message: str = "Monthly token quota exceeded", entitlement: dict | None = None):
        super().__init__(message, 402)
        self.entitlement = entitlement


class LexioPromptNotFoundError(LexioError):
    def __init__(self, slug: str):
        super().__init__(f"Prompt not found: {slug}", 404)


class LexioVariableInterpolationError(LexioError):
    def __init__(self, missing: list[str]):
        super().__init__(f"Missing required template variables: {', '.join(missing)}")


class LexioNetworkError(LexioError):
    def __init__(self, message: str):
        super().__init__(message)


class LexioEntitlementError(LexioError):
    def __init__(self, message: str):
        super().__init__(message, 403)

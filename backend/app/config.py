from functools import lru_cache
from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    SUPABASE_URL: str = ""
    SUPABASE_SERVICE_ROLE_KEY: str = ""
    SUPABASE_PUBLISHABLE_KEY: str = ""
    SUPABASE_JWT_SECRET: str = ""  # legacy HS256; unused when SUPABASE_JWKS_URL is set
    SUPABASE_JWKS_URL: str = ""

    REDIS_URL: str = "redis://localhost:6379/0"
    # Injected by the Vercel Marketplace Upstash integration (rediss:// TCP/TLS URL).
    # Used only when REDIS_URL is not set at all; explicit REDIS_URL=none still disables Redis.
    KV_URL: str = ""
    # Same integration installed with the `REDIS_HOST_` prefix (TCP rediss:// URLs only; REST vars ignored).
    REDIS_HOST_REDIS_URL: str = ""
    REDIS_HOST_KV_URL: str = ""
    # Redis client tuning (serverless-safe defaults; see app/redis_client.py)
    REDIS_SOCKET_TIMEOUT: float = 2.0
    REDIS_CONNECT_TIMEOUT: float = 2.0
    REDIS_HEALTH_CHECK_INTERVAL: int = 30
    REDIS_POOL_TIMEOUT: float = 2.0  # max wait for a free pooled connection
    REDIS_MAX_CONNECTIONS: int | None = None  # default: 5 on Vercel, unbounded on VM

    # asyncpg connection string for lexio_worker role (background jobs)
    DATABASE_URL: str = ""

    EVAL_CALLBACK_SECRET: str = ""

    ENVIRONMENT: str = "development"

    GROQ_API_KEY: str = ""
    GROQ_JUDGE_MODEL: str = "llama-3.1-8b-instant"
    GROQ_BASE_URL: str = "https://api.groq.com/openai"

    SMTP_HOST: str = "smtp.resend.com"
    SMTP_PORT: int = 587
    SMTP_USER: str = "resend"
    SMTP_PASSWORD: str = ""
    SMTP_FROM: str = "Lexio <notifications@lexio.studio>"
    MAX_NOTIFICATION_ATTEMPTS: int = 3

    @model_validator(mode="after")
    def _redis_url_fallback(self):
        if "REDIS_URL" not in self.model_fields_set:
            for candidate in (self.KV_URL, self.REDIS_HOST_REDIS_URL, self.REDIS_HOST_KV_URL):
                if candidate.strip():
                    self.REDIS_URL = candidate.strip()
                    break
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()


def redis_enabled(url: str | None) -> bool:
    """False when REDIS_URL is empty or a sentinel (Vercel env vars cannot be empty)."""
    return bool(url) and url.strip().lower() not in {"", "none", "disabled", "off"}

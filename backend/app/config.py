from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    SUPABASE_URL: str = ""
    SUPABASE_SERVICE_ROLE_KEY: str = ""
    SUPABASE_PUBLISHABLE_KEY: str = ""
    SUPABASE_JWT_SECRET: str = ""  # legacy HS256; unused when SUPABASE_JWKS_URL is set
    SUPABASE_JWKS_URL: str = ""

    REDIS_URL: str = "redis://localhost:6379/0"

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


@lru_cache
def get_settings() -> Settings:
    return Settings()


def redis_enabled(url: str | None) -> bool:
    """False when REDIS_URL is empty or a sentinel (Vercel env vars cannot be empty)."""
    return bool(url) and url.strip().lower() not in {"", "none", "disabled", "off"}

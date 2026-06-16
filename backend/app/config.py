from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    SUPABASE_URL: str = ""
    SUPABASE_SERVICE_ROLE_KEY: str = ""
    SUPABASE_ANON_KEY: str = ""
    SUPABASE_JWT_SECRET: str = ""  # legacy HS256; unused when SUPABASE_JWKS_URL is set
    SUPABASE_JWKS_URL: str = ""

    REDIS_URL: str = "redis://localhost:6379/0"

    # asyncpg connection string for lexio_worker role (background jobs)
    DATABASE_URL: str = ""

    EVAL_CALLBACK_SECRET: str = ""

    STRIPE_SECRET_KEY: str = ""
    STRIPE_WEBHOOK_SECRET: str = ""

    ENVIRONMENT: str = "development"

    DEEPSEEK_API_KEY: str = ""
    DEEPEVAL_JUDGE_MODEL: str = "deepseek-chat"
    DEEPSEEK_BASE_URL: str = "https://api.deepseek.com"


@lru_cache
def get_settings() -> Settings:
    return Settings()

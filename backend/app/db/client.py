from supabase import create_client, AsyncClient, ClientOptions

from app.config import Settings


def get_service_client(settings: Settings) -> AsyncClient:
    return create_client(settings.SUPABASE_URL, settings.SUPABASE_SERVICE_ROLE_KEY)


def get_user_client(jwt_token: str, settings: Settings) -> AsyncClient:
    return create_client(
        settings.SUPABASE_URL,
        settings.SUPABASE_PUBLISHABLE_KEY,
        options=ClientOptions(headers={"Authorization": f"Bearer {jwt_token}"}),
    )

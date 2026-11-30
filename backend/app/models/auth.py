from pydantic import BaseModel


class UserContext(BaseModel):
    user_id: str       # Supabase auth UUID
    org_id: str        # organisation UUID from app_metadata
    role: str          # owner | admin | member | viewer
    jwt_token: str     # original token for forwarding to Supabase client


class ApiKeyContext(BaseModel):
    org_id: str
    api_key_id: str
    scopes: list[str]
    # None = the key may act on every prompt in its org; otherwise only on these
    # prompts. Enforced on promotion routes (see services/promotion.py).
    prompt_ids: list[str] | None = None

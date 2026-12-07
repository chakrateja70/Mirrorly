from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str
    jwt_secret: str
    cors_origins: list[str] = []
    cookie_secure: bool = True  # set false only for plain-http local dev without the Vite proxy
    jwt_days: int = 7
    budget_pin: str = "1234"  # PIN required to change categories and budgets
    groq_api_key: str = ""  # empty = chat assistant disabled
    # Fallback keys (other Groq accounts, so separate rate limits): tried in order when the one before is rate limited
    groq_api_key_2: str = ""
    groq_api_key_3: str = ""
    groq_model: str = "openai/gpt-oss-20b"  # must support structured outputs (json_schema)
    groq_plan_model: str = "openai/gpt-oss-120b"  # Food & Health plans: the bigger model writes better ones
    groq_whisper_model: str = "whisper-large-v3-turbo"  # voice messages -> text (multilingual: Hindi, Hinglish, ...)
    # Food & Health (meals, sleep, screen time, day plans). Off: hidden in the app, and the assistant doesn't log or
    # answer it. Data already logged is kept; set HEALTH_ENABLED=true to bring it all back.
    health_enabled: bool = False

    @property
    def groq_api_keys(self) -> list[str]:
        """The Groq keys in fallback order: primary first; blanks and repeats left out."""
        keys = [k.strip() for k in (self.groq_api_key, self.groq_api_key_2, self.groq_api_key_3)]
        return list(dict.fromkeys(k for k in keys if k))


settings = Settings()

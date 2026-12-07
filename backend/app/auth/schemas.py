import uuid

from pydantic import BaseModel, ConfigDict, EmailStr, Field

from app.config import settings


class RegisterIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    name: str = Field(min_length=1, max_length=100)
    currency: str = Field(default="INR", pattern=r"^[A-Z]{3}$")


class LoginIn(BaseModel):
    email: EmailStr
    password: str


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    name: str
    currency: str
    health: bool = Field(default_factory=lambda: settings.health_enabled)  # Food & Health shown in the app

from dataclasses import dataclass
import os
import re
from typing import Iterable, Optional

from django.conf import settings

SUPER_ADMIN_EMAILS = {
    e.strip().lower()
    for e in os.environ.get("SUPER_ADMIN_EMAIL", "puttasujith265@gmail.com").split(",")
    if e.strip()
}


class AppError(Exception):
    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        refresh_required: bool = False,
        retry_after: Optional[int] = None,
    ):
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.refresh_required = refresh_required
        self.retry_after = retry_after


@dataclass(frozen=True)
class Actor:
    user_id: str
    display_name: str
    role: str
    scope_id: Optional[str] = None
    is_demo: bool = True
    email: str = ""
    email_verified: bool = False

    def to_dict(self, key: str = "") -> dict:
        data = {
            "userId": self.user_id,
            "displayName": self.display_name,
            "role": self.role,
            "isDemo": self.is_demo,
        }
        if key:
            data["key"] = key
        if self.scope_id:
            data["scopeId"] = self.scope_id
        return data


DEMO_ACTORS: dict[str, Actor] = {
    "coord-central": Actor(
        user_id="demo-coord-central",
        display_name="Meera Nair (Demo)",
        role="COLLECTION_COORDINATOR",
        scope_id="pt-central",
    ),
    "shelter-north": Actor(
        user_id="demo-shelter-north",
        display_name="Rohan Verma (Demo)",
        role="SHELTER_COORDINATOR",
        scope_id="sh-north",
    ),
    "vol-asha": Actor(
        user_id="demo-vol-asha",
        display_name="Asha Patel (Demo)",
        role="VOLUNTEER",
    ),
    "vol-kabir": Actor(
        user_id="demo-vol-kabir",
        display_name="Kabir Sen (Demo)",
        role="VOLUNTEER",
    ),
    "admin": Actor(
        user_id="demo-admin",
        display_name="System Admin (Demo)",
        role="ADMIN",
    ),
}

VOLUNTEER_PATTERN = re.compile(r"^vol-[a-zA-Z0-9_-]{1,32}$")


def resolve_actor(headers: dict[str, str]) -> Actor:
    if settings.FROSTLINK_AUTH_MODE == "cognito":
        # Trusted claims forwarded exclusively by API Gateway HTTP API JWT authorizer via lambda_handler.
        sub = headers.get("x-cognito-sub", "").strip()
        if not sub:
            raise AppError(401, "UNAUTHENTICATED", "Verified Cognito JWT token is required.")
        raw_role = headers.get("x-cognito-role", "VOLUNTEER").strip().upper()
        valid_roles = {"COLLECTION_COORDINATOR", "SHELTER_COORDINATOR", "VOLUNTEER", "ADMIN"}
        role = raw_role if raw_role in valid_roles else "VOLUNTEER"
        display_name = (
            headers.get("x-cognito-name", "").strip()
            or headers.get("x-cognito-email", "").strip()
            or f"User {sub[:8]}"
        )
        scope_id = headers.get("x-cognito-scope", "").strip() or None
        email = headers.get("x-cognito-email", "").strip().lower()
        requested_view_role = headers.get("x-active-role", "").strip().upper()

        def _apply_admin_stepdown(base_role: str) -> str:
            if base_role == "ADMIN" and requested_view_role in valid_roles:
                return requested_view_role
            return base_role

        is_super_admin = email in SUPER_ADMIN_EMAILS
        # Use trusted backend UserProfile role/scope (DynamoDB on AWS across all Lambda containers, SQLite locally).
        try:
            if settings.FROSTLINK_DYNAMODB_TABLE:
                from .dynamodb_adapter import get_user_store

                store = get_user_store(settings.FROSTLINK_DYNAMODB_TABLE)
                ddb_item = store.get_profile(sub)
                if ddb_item:
                    if str(ddb_item.get("accountStatus", "ACTIVE")).upper() != "ACTIVE":
                        raise AppError(403, "ACCOUNT_DEACTIVATED", "This account has been deactivated.")
                    ddb_role = "ADMIN" if is_super_admin else str(ddb_item.get("role", "VOLUNTEER")).upper()
                    safe_role = ddb_role if ddb_role in valid_roles else "VOLUNTEER"
                    return Actor(
                        user_id=sub,
                        display_name=str(ddb_item.get("displayName") or display_name),
                        role=_apply_admin_stepdown(safe_role),
                        scope_id=str(ddb_item.get("scopeId") or "") or None,
                        is_demo=False,
                        email=str(ddb_item.get("email") or email),
                        email_verified=bool(ddb_item.get("emailVerified", bool(email))),
                    )
                if not is_super_admin and email:
                    grant = store.get_email_grant(email)
                    if grant:
                        grant_role = str(grant.get("role", "VOLUNTEER")).upper()
                        role = grant_role if grant_role in valid_roles else "VOLUNTEER"
                        scope_id = str(grant.get("scopeId") or "") or None
            else:
                from .models import UserProfile

                existing = UserProfile.objects.filter(user_id=sub).first()
                if existing:
                    if existing.account_status != "ACTIVE":
                        raise AppError(403, "ACCOUNT_DEACTIVATED", "This account has been deactivated.")
                    effective_role = "ADMIN" if is_super_admin else (existing.role if existing.role in valid_roles else "VOLUNTEER")
                    return Actor(
                        user_id=existing.user_id,
                        display_name=existing.display_name or display_name,
                        role=_apply_admin_stepdown(effective_role),
                        scope_id=existing.scope_id or None,
                        is_demo=False,
                        email=existing.email or email,
                        email_verified=existing.email_verified or bool(email),
                    )
        except AppError:
            raise
        except Exception:
            pass
        return Actor(
            user_id=sub,
            display_name=display_name,
            role=_apply_admin_stepdown("ADMIN" if is_super_admin else role),
            scope_id=None if is_super_admin else scope_id,
            is_demo=False,
            email=email,
            email_verified=bool(email),
        )

    # 1. Check opaque backend session token (Authorization: Bearer <token>) in local demo mode
    auth_header = headers.get("authorization", "").strip()
    if auth_header.lower().startswith("bearer "):
        token = auth_header[7:].strip()
        if token:
            from .models import AuthSession

            session = AuthSession.objects.select_related("user").filter(token=token).first()
            if not session:
                raise AppError(401, "UNAUTHENTICATED", "Invalid or expired session token.")
            user = session.user
            if user.account_status != "ACTIVE":
                raise AppError(403, "ACCOUNT_DEACTIVATED", "This account has been deactivated.")
            return Actor(
                user_id=user.user_id,
                display_name=user.display_name,
                role=user.role,
                scope_id=user.scope_id or None,
                is_demo=(user.auth_provider == "local-demo"),
            )

    raw_key = headers.get("x-demo-actor", "").strip()
    if not raw_key:
        raise AppError(
            401,
            "UNAUTHENTICATED",
            "Missing authentication. Sign in or provide x-demo-actor in local demo mode.",
        )

    if raw_key in DEMO_ACTORS:
        return DEMO_ACTORS[raw_key]

    if VOLUNTEER_PATTERN.match(raw_key):
        return Actor(
            user_id=f"demo-{raw_key}",
            display_name=f"Volunteer {raw_key[4:]} (Demo)",
            role="VOLUNTEER",
            is_demo=True,
        )

    raise AppError(401, "UNAUTHENTICATED", "Unknown demo actor identifier.")


def require_role(actor: Actor, allowed: Iterable[str], action_label: str) -> None:
    if actor.role not in allowed:
        raise AppError(
            403,
            "FORBIDDEN",
            f"Role {actor.role} is not authorized to {action_label}.",
        )

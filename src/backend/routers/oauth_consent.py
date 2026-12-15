"""
OAuth consent: the backend half of the frontend's /oauth/consent page.

When an app such as Claude connects to the MCP server, it sends the user to Supabase Auth's
OAuth 2.1 server, which redirects to our consent page with an `authorization_id`. The page asks
the user (signed in to our app) whether to allow it, through these endpoints. They proxy to
Supabase Auth's REST API with the *user's* access token, the same calls supabase-js makes in
`auth.oauth.getAuthorizationDetails` / `approveAuthorization` / `denyAuthorization`, so the
frontend keeps talking to this backend only.
"""

import logging
from typing import Any

import fastapi
import httpx
from fastapi import APIRouter, Depends, Path, Request, status

from ..auth.auth import api_key_auth, get_current_user
from ..helper import environment as env
from ..helper.rate_limiter import RATE_LIMITS, limiter
from ..schemas.requests import OAuthConsentRequest
from ..schemas.responses import OAuthAuthorizationResponse, OAuthConsentResponse

logger = logging.getLogger(__name__)

router = APIRouter()

#? This router prefix is /oauth

# Supabase's ids are URL-safe tokens. Pinning the shape keeps a crafted id from adding path
# segments to the upstream URL.
AuthorizationId = Path(..., pattern=r"^[A-Za-z0-9_-]{1,128}$", description="From the consent page URL")

EXPIRED_MESSAGE = (
    "This connection request has expired or was already answered. "
    "Start connecting again from the app that sent you here."
)


def _authorizations_url(authorization_id: str) -> str:
    return f"{env.PROJECT_URL}/auth/v1/oauth/authorizations/{authorization_id}"


def _headers(access_token: str) -> dict[str, str]:
    return {"apikey": env.ANON_KEY, "Authorization": f"Bearer {access_token}"}


def _raise_for_upstream(response: httpx.Response, action: str) -> None:
    """Map Supabase Auth's errors: its 4xx are about this request, its 5xx are its outage."""
    if response.is_success:
        return
    logger.warning(f"Supabase OAuth {action} failed: {response.status_code} {response.text[:300]}")
    if response.status_code in (400, 404, 410):
        raise fastapi.HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=EXPIRED_MESSAGE)
    if response.status_code in (401, 403):
        # Our token was accepted by get_current_user, so this is Supabase refusing this user
        # this authorization (e.g. it was started for another account).
        raise fastapi.HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This connection request can't be answered from this account.",
        )
    raise fastapi.HTTPException(
        status_code=status.HTTP_502_BAD_GATEWAY,
        detail="Could not reach the sign-in service; try again shortly.",
    )


def _parse_authorization(data: dict[str, Any]) -> OAuthAuthorizationResponse:
    # Already consented: Supabase answers with only where to go next.
    if "authorization_id" not in data:
        redirect_url = data.get("redirect_url")
        if not isinstance(redirect_url, str):
            raise ValueError("authorization response has neither details nor redirect_url")
        return OAuthAuthorizationResponse(redirect_url=redirect_url)

    client = data.get("client") or {}
    scope = data.get("scope")
    return OAuthAuthorizationResponse(
        authorization_id=data["authorization_id"],
        client_name=client.get("name") or None,
        client_uri=client.get("uri") or None,
        client_logo_uri=client.get("logo_uri") or None,
        redirect_uri=data.get("redirect_uri") or None,
        scopes=scope.split() if isinstance(scope, str) else [],
    )


@router.get("/authorizations/{authorization_id}", response_model=OAuthAuthorizationResponse)
@limiter.limit(RATE_LIMITS["auth"])
async def get_authorization(
    request: Request,
    authorization_id: str = AuthorizationId,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> OAuthAuthorizationResponse:
    """Who is asking for access, for the consent page; or where to go if no consent is needed."""
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.get(
                _authorizations_url(authorization_id), headers=_headers(user["access_token"])
            )
        _raise_for_upstream(response, "authorization lookup")
        return _parse_authorization(response.json())
    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error(f"OAuth authorization lookup failed: {e}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Could not load the connection request; try again shortly.",
        )


@router.post("/authorizations/{authorization_id}/consent", response_model=OAuthConsentResponse)
@limiter.limit(RATE_LIMITS["auth"])
async def answer_authorization(
    request: Request,
    body: OAuthConsentRequest,
    authorization_id: str = AuthorizationId,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
) -> OAuthConsentResponse:
    """Approve or deny the request. Returns the client's callback URL to send the user to."""
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.post(
                f"{_authorizations_url(authorization_id)}/consent",
                json={"action": body.action},
                headers=_headers(user["access_token"]),
            )
        _raise_for_upstream(response, f"consent ({body.action})")
        redirect_url = response.json().get("redirect_url")
        if not isinstance(redirect_url, str):
            raise ValueError("consent response without redirect_url")
        logger.info(f"OAuth authorization {body.action}d by user {user['user_id']}")
        return OAuthConsentResponse(redirect_url=redirect_url)
    except fastapi.HTTPException:
        raise
    except Exception as e:
        logger.error(f"OAuth consent failed: {e}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Could not save your answer; try again shortly.",
        )

import logging
import pprint
from typing import Any

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import APIKeyHeader
from jwt import PyJWTError

from ..helper import environment as env

# ================================================================================================
#                                   Settings and Configuration
# ================================================================================================

# set up logging
logger = logging.getLogger(__name__)

# Ensure logger inherits from root logger configuration
# This will be configured by backend_server.py
logger.setLevel(logging.INFO)



API_KEY: str | None = env.API_KEY
PROJECT_URL: str | None = env.PROJECT_URL
ANON_KEY: str | None = env.ANON_KEY
SUPABASE_JWT_SECRET: str = env.SUPABASE_JWT_SECRET
ADMIN_KEY: str | None = env.ADMIN_KEY
T212_SYNC_JOB_SECRET: str | None = env.T212_SYNC_JOB_SECRET

api_key_header = APIKeyHeader(name="X-API-KEY", auto_error=False, scheme_name="API Key")
supabase_refresh_token_header = APIKeyHeader(name="X-Refresh-Token", auto_error=False, scheme_name="Refresh Token")
authorization_header = APIKeyHeader(name="Authorization", auto_error=False, scheme_name="Bearer Token")
admin_key_header = APIKeyHeader(name="X-Admin-Key", auto_error=False, scheme_name="Admin Key")
job_secret_header = APIKeyHeader(name="X-Job-Secret", auto_error=False, scheme_name="Job Secret")


# ================================================================================================
#                                       API key
# ================================================================================================


async def api_key_auth(api_key: str = Depends(api_key_header)) -> str:
    """
    Dependency to check for API key in request headers.
    Raises HTTPException if API key is missing or invalid.
    Returns the validated API key.
    """
    if not api_key:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, 
            detail="API key is missing",
        )
    
    if api_key != API_KEY:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, 
            detail="Invalid API key"
        )

    return api_key

# ================================================================================================
#                                   SUPABASE keys
# ================================================================================================


async def get_supabase_refresh_token(
    refresh_token: str = Depends(supabase_refresh_token_header)
) -> str:
    """
    Dependency to retrieve Supabase refresh token from request headers.
    Just checks format, doesn't verify the token.
    Returns the token string if present and properly formatted.
    """

    if not refresh_token:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Empty refresh token"
        )
    
    if refresh_token.startswith("Bearer "):
        token = refresh_token.split(" ")[1]
    else:
        # Direct token without Bearer prefix
        token = refresh_token
    
    return token
    

# ================================================================================================
#                                   JWT Authentication
# ================================================================================================

    
def bearer_token(authorization: str) -> str:
    """Strip an optional `Bearer ` prefix from an Authorization header value."""
    if authorization.startswith("Bearer "):
        return authorization.split(" ")[1]
    return authorization


def decode_access_token(access_token: str) -> dict[str, Any]:
    """
    Verify a Supabase access token's signature and expiry, and return its claims.

    Framework-agnostic on purpose: raises PyJWT's own errors (`jwt.ExpiredSignatureError`,
    a subclass of `jwt.InvalidTokenError`) so each caller maps them to its own protocol —
    HTTP 498/401 in `get_current_user`, a tool error in the MCP server.
    """
    # leeway allows for 5 seconds of clock difference between systems
    # options parameter disables audience verification since Supabase handles this
    claims: dict[str, Any] = jwt.decode(
        access_token,
        SUPABASE_JWT_SECRET,
        algorithms=["HS256"],
        leeway=5,
        options={"verify_aud": False},
    )
    return claims


async def get_current_user(
        authorization: str = Depends(authorization_header)
):
    """Extract and decode JWT from Authorization header"""
    if not authorization:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Authorization header is missing",
            headers={"WWW-Authenticate": "Bearer"},
        )
    

    access_token = bearer_token(authorization)

    try:
        payload = decode_access_token(access_token)

    except jwt.ExpiredSignatureError as e:
        logger.error("JWT token expired")
        logger.info(f"Error details: {e}")
        raise HTTPException(
            status_code=498,  # Custom status code for token expired
            detail="Token expired",
            headers={"WWW-Authenticate": "Bearer", "X-Token-Status": "expired"}
        )
    except (PyJWTError, jwt.InvalidTokenError) as e:
        logger.error("JWT validation error")
        logger.info(f"Error details: {e}")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid token",
            headers={"WWW-Authenticate": "Bearer"}
        )

    try:        
        return {
            "user_id": payload["sub"], 
            "email": payload.get("email"),
            "access_token": access_token
        }
    except Exception as e:
        logger.error("Error decoding JWT payload")
        logger.info(f"Error details: {e}\n Payload: {pprint.pformat(payload)}")
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Error decoding supabase JWT payload")


    

# ================================================================================================
#                                   Admin Key Authentication
# ================================================================================================

async def admin_key_auth(admin_key: str = Depends(admin_key_header)) -> str:
    """
    Dependency to check for Admin key in request headers.
    Raises HTTPException if Admin key is missing or invalid.
    Returns the validated Admin key.
    """
    if not admin_key:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, 
            detail="Admin key is missing",
        )
    
    if admin_key != ADMIN_KEY:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Admin key"
        )

    return admin_key


# ================================================================================================
#                                   Job Secret Authentication
# ================================================================================================

async def job_secret_auth(job_secret: str = Depends(job_secret_header)) -> str:
    """
    Dependency for unattended background jobs on the Pi (the Trading212 sync and the daily
    recurring auto-post). Both share T212_SYNC_JOB_SECRET. Deliberately a separate secret from ADMIN_KEY -- this one lives unattended in a
    long-running process outside this server, so a leak there should not also compromise
    admin-only endpoints reachable from a browser.
    """
    if not job_secret:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Job secret is missing",
        )

    if not T212_SYNC_JOB_SECRET or job_secret != T212_SYNC_JOB_SECRET:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid job secret"
        )

    return job_secret



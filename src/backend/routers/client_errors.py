# fastapi
# logging
import logging

from fastapi import APIRouter, BackgroundTasks, Depends, Request

# auth dependencies
from ..auth.auth import api_key_auth

# helper
from ..helper.notifications import alert_client_error

# rate limiting
from ..helper.rate_limiter import RATE_LIMITS, limiter
from ..schemas.requests import ClientErrorRequest
from ..schemas.responses import MessageResponse

# ================================================================================================
#                                   Settings and Configuration
# ================================================================================================

# Create logger for this module
logger = logging.getLogger(__name__)

# ================================================================================================
#                                   Router Configuration
# ================================================================================================

router = APIRouter()

#? This router prefix is /client-errors


@router.post("/", response_model=MessageResponse)
@limiter.limit(RATE_LIMITS["client_errors"])
async def report_client_error(
    request: Request,
    body: ClientErrorRequest,
    background_tasks: BackgroundTasks,
    api_key: str = Depends(api_key_auth),
) -> MessageResponse:
    """
    Receive a frontend crash report and forward it to the developer as an ntfy push.

    Deliberately not behind login: a crash can happen on the login page or after the session
    expired. The API key check still keeps random internet traffic out.
    """
    # Pathname only (the frontend never sends the query string, the schema strips it anyway), so
    # nothing here is user data. The stack stays at INFO: it is long and only useful when digging.
    logger.warning(f"Client error on {body.page or '?'} (v{body.app_version or '?'}): {body.message}")
    if body.stack:
        logger.info(f"Client error stack: {body.stack}")

    # Off the request path: the ntfy POST can take up to its 5s timeout.
    background_tasks.add_task(alert_client_error, body.message, body.page)

    return MessageResponse(success=True, message="Error report received")

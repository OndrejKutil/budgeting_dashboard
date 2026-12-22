# fastapi
# logging
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware
from starlette.background import BackgroundTask

# import env configuration
from .helper import environment as env
from .helper.errors import flatten_validation_errors, generate_error_id
from .helper.notifications import alert_server_error

# mcp server
from .mcp_server.server import http_app as mcp_http_app
from .mcp_server.server import server as mcp

# ================================================================================================
#                                   Settings and Configuration
# ================================================================================================


# set up logging
formatter: logging.Formatter = logging.Formatter('%(asctime)s - %(name)s - %(levelname)s - %(message)s')

for handler in logging.root.handlers[:]:
    logging.root.removeHandler(handler)

console_handler: logging.StreamHandler = logging.StreamHandler()
console_handler.setLevel(logging.INFO)
console_handler.setFormatter(formatter)

root_logger: logging.Logger = logging.getLogger()
root_logger.setLevel(logging.INFO)
root_logger.addHandler(console_handler)

# Create logger for this module
logger: logging.Logger = logging.getLogger(__name__)
logger.info("Starting backend server...")

# Import rate limiter (deliberately after logging setup above)
from .helper.rate_limiter import RATE_LIMITS, limiter  # noqa: E402

PROJECT_URL: str = env.PROJECT_URL
ANON_KEY: str = env.ANON_KEY

FRONTEND_URLS: list[str] = env.FRONTEND_URL

# Initialize FastAPI app
@asynccontextmanager
async def lifespan(app: FastAPI):
    async with mcp.session_manager.run():   # mounted apps don't run their own startup,
        yield                               # so the host app has to start the MCP one

app : FastAPI = FastAPI(lifespan=lifespan)



# GZip compression for responses >= 1kb
app.add_middleware(GZipMiddleware, minimum_size=1000)

# CORS configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=FRONTEND_URLS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Configure rate limiting
app.state.limiter = limiter
app.add_middleware(SlowAPIMiddleware)


# ================================================================================================
#                                   Error Handling
# ================================================================================================
# Every error response — known business errors raised as HTTPException, validation failures,
# rate limiting, and truly unexpected exceptions — is normalized to the same
# {"detail": str, "error_id": str | None} shape so the frontend only has one field to read.
# `error_id` is set only for unexpected 500s: it's what a user can quote back so the matching
# `logger.error(...)` line can be found without needing an external error-tracking service.


@app.exception_handler(RateLimitExceeded)
async def rate_limit_exceeded_handler(request: Request, exc: RateLimitExceeded) -> JSONResponse:
    response = JSONResponse(
        {"detail": f"Rate limit exceeded: {exc.detail}. Please try again later.", "error_id": None},
        status_code=429,
    )
    limiter._inject_headers(response, request.state.view_rate_limit)
    return response


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    # exc.errors() can include the raw "input" value (request body contents, which may hold
    # secrets like a Trading212 API key on a malformed /trading212/connection POST) -- logging
    # the flattened, message-only string instead avoids writing that into the server log.
    flattened = flatten_validation_errors(exc.errors())
    logger.warning(f"Validation failed for {request.method} {request.url.path}: {flattened}")
    return JSONResponse(
        {"detail": flattened, "error_id": None},
        status_code=422,
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    error_id = generate_error_id()
    logger.error(
        f"Unhandled error [{error_id}] on {request.method} {request.url.path}: {exc}",
        exc_info=True,
    )
    # Prefer the route template so ids in the path don't make every request look like a new
    # failure to the alert cooldown. Unmatched routes never reach a handler that raises, but fall
    # back to the raw path anyway.
    route = getattr(request.scope.get("route"), "path", None) or request.url.path
    # As a background task the (up to 5s) ntfy POST runs in the threadpool after the 500 has
    # already been sent, so it can neither delay nor break the response.
    return JSONResponse(
        {"detail": "Something went wrong on our end.", "error_id": error_id},
        status_code=500,
        background=BackgroundTask(alert_server_error, request.method, route, exc, error_id),
    )

# Include routers (deliberately imported here, after the exception handlers they rely on)
from .routers import (  # noqa: E402
    account_groups,
    accounts,
    budgets,
    categories,
    client_errors,
    dividends,
    export,
    features,
    imports,
    investment_scenarios,
    investment_taxes,
    investments,
    login,
    market_data,
    merchants,
    monthly_analytics,
    net_worth,
    oauth_consent,
    profile,
    recurring,
    savings_funds,
    screenshot_import,
    shared_costs,
    statement_import,
    summary,
    tags,
    token_refresh,
    trading212,
    transactions,
    yearly_analytics,
)

app.include_router(transactions.router, prefix="/transactions", tags=["Transactions"])
app.include_router(merchants.router, prefix="/merchants", tags=["Merchants"])
app.include_router(tags.router, prefix="/tags", tags=["Tags"])
app.include_router(token_refresh.router, prefix="/refresh", tags=["Token refresh"])
app.include_router(export.router, prefix="/export", tags=["Export"])
app.include_router(categories.router, prefix="/categories", tags=["Categories"])
app.include_router(accounts.router, prefix="/accounts", tags=["Accounts"])
app.include_router(account_groups.router, prefix="/account-groups", tags=["Account Groups"])
app.include_router(profile.router, prefix="/profile", tags=["Profile"])
app.include_router(summary.router, prefix="/summary", tags=["Summary"])
app.include_router(login.router, prefix="/auth", tags=["Authentication"])
app.include_router(yearly_analytics.router, prefix="/yearly", tags=["Yearly Analytics"])
app.include_router(monthly_analytics.router, prefix="/monthly", tags=["Monthly Analytics"])
app.include_router(savings_funds.router, prefix="/funds", tags=["Savings Funds"])
app.include_router(budgets.router, prefix="/budgets", tags=["Budgets"])
app.include_router(dividends.router, prefix="/dividends", tags=["Dividends"])
app.include_router(recurring.router, prefix="/recurring", tags=["Recurring"])
app.include_router(net_worth.router, prefix="/net-worth", tags=["Net Worth"])
app.include_router(features.router, prefix="/features", tags=["Features"])
app.include_router(screenshot_import.router, prefix="/screenshot-import", tags=["Screenshot Import"])
app.include_router(shared_costs.router, prefix="/shared-costs", tags=["Shared Costs"])
app.include_router(statement_import.router, prefix="/statement-import", tags=["Statement Import"])
app.include_router(imports.router, prefix="/imports", tags=["Imports"])
app.include_router(trading212.router, prefix="/trading212", tags=["Trading212"])
app.include_router(investments.router, prefix="/investments", tags=["Investments"])
app.include_router(investment_taxes.router, prefix="/investments/tax", tags=["Investment taxes"])
app.include_router(market_data.router, prefix="/market-data", tags=["Market data"])
app.include_router(investment_scenarios.router, prefix="/investments", tags=["Investments"])
app.include_router(client_errors.router, prefix="/client-errors", tags=["Client Errors"])
app.include_router(oauth_consent.router, prefix="/oauth", tags=["OAuth Consent"])


# ================================================================================================
#                                       Root API Endpoints
# ================================================================================================


@app.get("/")
@limiter.limit(RATE_LIMITS["health"])
async def root(request: Request):
    return {"message": "Backend server is running!"}


@app.get("/health")
@limiter.limit(RATE_LIMITS["health"])
async def health_check(request: Request):
    return {"status": "healthy"}


@app.get("/version")
@limiter.limit(RATE_LIMITS["health"])
async def get_version(request: Request):
    return {"version": "1.0.0", "description": "Budgeting Dashboard Backend Server"}


# Mount MCP server
app.mount("/", mcp_http_app())

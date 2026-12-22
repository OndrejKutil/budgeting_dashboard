# fastapi
# logging
import logging

# other
from datetime import datetime

import fastapi
from fastapi import APIRouter, Depends, Query, Request, status

# auth dependencies
from ..auth.auth import api_key_auth, get_current_user

# Load environment variables
from ..helper.calculations.monthly_forecast_calc import _monthly_forecast
from ..helper.calculations.monthly_page_calc import _monthly_analytics

# rate limiting
from ..helper.rate_limiter import RATE_LIMITS, limiter

# schemas
from ..schemas.base import MonthlyAnalyticsData
from ..schemas.responses import MonthlyAnalyticsResponse, SpendingForecastResponse
from .recurring import _today

# ================================================================================================
#                                   Settings and Configuration
# ================================================================================================

# Load environment variables

# Create logger for this module
logger = logging.getLogger(__name__)

# ================================================================================================
#                                   Router Configuration
# ================================================================================================

router = APIRouter()

#? prefix - /monthly


@router.get('/analytics', response_model=MonthlyAnalyticsResponse)
@limiter.limit(RATE_LIMITS["heavy"])
async def get_monthly_analytics(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
    year: int = Query(datetime.now().year, description='Year for analytics'),
    month: int = Query(datetime.now().month, description='Month for analytics (1-12)'),
    base_currency: str = Query('CZK', description='Currency to convert all amounts into'),
) -> MonthlyAnalyticsResponse:
    '''
    Get comprehensive monthly analytics including totals, daily spending heatmap, 
    category breakdown, and spending type analysis.
    
    Returns structured data ready for frontend dashboard consumption.
    '''
    
    # Validate month parameter
    if month < 1 or month > 12:
        logger.warning(f'Invalid month parameter: {month}')
        raise fastapi.HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail='Month must be between 1 and 12'
        )
       
    try:
        analytics_data: MonthlyAnalyticsData = _monthly_analytics(user['access_token'], year, month, base_currency)

        return MonthlyAnalyticsResponse(
            data=analytics_data,
            success=True,
            message=f'Monthly analytics for {analytics_data.month_name} {year} retrieved successfully'
        )
        
    except ValueError as e:
        logger.warning(f'Invalid parameters for get_monthly_analytics: {str(e)}')
        logger.info(f'Query parameters - year: {year}, month: {month}')
        
        raise fastapi.HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, 
            detail='Invalid year or month parameters'
        )
    
    except ConnectionError as e:
        logger.error(f'Database connection failed: {str(e)}')
        logger.info(f'Query parameters - year: {year}, month: {month}')
        
        raise fastapi.HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail='Database connection failed. Please try again later.'
        )
        
    except Exception as e:
        logger.error(f'Database query failed for get_monthly_analytics: {str(e)}')
        logger.info(f'Query parameters - year: {year}, month: {month}')
        logger.error('Failed to fetch monthly analytics from database')
        
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, 
            detail='Failed to generate monthly analytics'
        )


# Not async: the backtest is a few hundred milliseconds of calculation, which would hold up every
# other request on the event loop. FastAPI runs a plain function in a worker thread.
@router.get('/forecast', response_model=SpendingForecastResponse)
@limiter.limit(RATE_LIMITS["heavy"])
def get_monthly_forecast(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
    year: int = Query(..., description='Year of the month to forecast'),
    month: int = Query(..., ge=1, le=12, description='Month to forecast (1-12)'),
    base_currency: str = Query('CZK', description='Currency to convert all amounts into'),
) -> SpendingForecastResponse:
    '''
    Expected spending by the end of the current month, per category, with a likely range and a
    check against the user's own past months. Only the current month has a forecast; for any
    other month data is null.
    '''
    today = _today()
    if (year, month) != (today.year, today.month):
        return SpendingForecastResponse(data=None, success=True, message='Only the current month has a forecast')

    try:
        return SpendingForecastResponse(
            data=_monthly_forecast(user['access_token'], today, base_currency),
            success=True,
            message='Spending forecast retrieved successfully',
        )
    except Exception as e:
        logger.error(f'get_monthly_forecast failed: {str(e)}')
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail='Failed to calculate the spending forecast'
        )

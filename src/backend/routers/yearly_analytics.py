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
from ..helper.calculations.yearly_page_calc import (
    _emergency_fund_analysis,
    _yearly_analytics,
    _yearly_heatmap,
)
from ..helper.calculations.yearly_worth_calc import yearly_worth

# rate limiting
from ..helper.rate_limiter import RATE_LIMITS, limiter

# schemas
from ..schemas.base import DailySpendingData, EmergencyFundData, YearlyAnalyticsData
from ..schemas.responses import (
    EmergencyFundResponse,
    HeatmapResponse,
    YearlyAnalyticsResponse,
    YearlyWorthResponse,
)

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

#? prefix - /yearly


@router.get('/analytics', response_model=YearlyAnalyticsResponse)
@limiter.limit(RATE_LIMITS["heavy"])
async def get_yearly_analytics(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
    year: int = Query(datetime.now().year, description='Year for analytics'),
    base_currency: str = Query('CZK', description='Currency to convert all amounts into'),
    include_one_offs: bool = Query(False, description='Count transactions marked as one-offs too'),
) -> YearlyAnalyticsResponse:
    '''
    Get comprehensive yearly analytics: totals, monthly breakdown and a comparison with the year before.
    '''
        
    try:
        analytics_data: YearlyAnalyticsData = _yearly_analytics(
            user['access_token'], year, base_currency, include_one_offs
        )

        return YearlyAnalyticsResponse(
            data=analytics_data,
            success=True,
            message=f'Yearly analytics for {year} retrieved successfully'
        )
        
    except ValueError as e:
        logger.warning(f'Invalid parameters for get_yearly_analytics: {str(e)}')
        logger.info(f'Query parameters - year: {year}')
        
        raise fastapi.HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, 
            detail='Invalid year parameter'
        )
    
    except ConnectionError as e:
        logger.error(f'Database connection failed: {str(e)}')
        logger.info(f'Query parameters - year: {year}')
        
        raise fastapi.HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail='Database connection failed. Please try again later.'
        )
        
    except Exception as e:
        logger.error(f'Database query failed for get_yearly_analytics: {str(e)}')
        logger.info(f'Query parameters - year: {year}')
        logger.error('Failed to fetch yearly analytics from database')
        
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, 
            detail='Failed to generate yearly analytics'
        )


@router.get('/emergency-fund', response_model=EmergencyFundResponse)
@limiter.limit(RATE_LIMITS["heavy"])
async def get_emergency_fund_analysis(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
    year: int = Query(datetime.now().year, description='Year for emergency fund calculation'),
    base_currency: str = Query('CZK', description='Currency to convert all amounts into'),
) -> EmergencyFundResponse:
    '''
    Get emergency fund analysis based on core expenses: a past year whole, the current one as the last twelve finished months.
    
    Calculates 3-month and 6-month emergency fund targets based on average monthly core expenses.
    '''
       
    try:
        emergency_fund_data: EmergencyFundData = _emergency_fund_analysis(user['access_token'], year, base_currency)

        return EmergencyFundResponse(
            data=emergency_fund_data,
            success=True,
            message=f"Emergency fund analysis for {year} retrieved successfully"
        )
        
    except ValueError as e:
        logger.warning(f'Invalid parameters for get_emergency_fund_analysis: {str(e)}')
        logger.info(f'Query parameters - year: {year}')
        
        raise fastapi.HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, 
            detail='Invalid year parameter'
        )
    
    except ConnectionError as e:
        logger.error(f'Database connection failed: {str(e)}')
        logger.info(f'Query parameters - year: {year}')
        
        raise fastapi.HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail='Database connection failed. Please try again later.'
        )
    
    except Exception as e:
        logger.error(f'Database query failed for get_emergency_fund_analysis: {str(e)}')
        logger.info(f'Query parameters - year: {year}')
        logger.error('Failed to fetch emergency fund analysis from database')

        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail='Failed to generate emergency fund analysis'
        )


@router.get('/heatmap', response_model=HeatmapResponse)
@limiter.limit(RATE_LIMITS["heavy"])
async def get_yearly_heatmap(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
    year: int = Query(datetime.now().year, description='Year for heatmap data'),
    base_currency: str = Query('CZK', description='Currency to convert all amounts into'),
) -> HeatmapResponse:
    '''
    Get daily spending totals for every day in the year that has expense transactions.
    Returns a flat list of { day: "YYYY-MM-DD", amount: float } used to render a
    GitHub-style full-year contribution heatmap.
    '''
    try:
        daily_data: list[DailySpendingData] = _yearly_heatmap(user['access_token'], year, base_currency)
        return HeatmapResponse(
            data=daily_data,
            success=True,
            message=f'Yearly heatmap for {year} retrieved successfully',
        )
    except ValueError as e:
        logger.warning(f'Invalid parameters for get_yearly_heatmap: {str(e)}')
        raise fastapi.HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail='Invalid year parameter')
    except ConnectionError as e:
        logger.error(f'Database connection failed: {str(e)}')
        raise fastapi.HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail='Database connection failed. Please try again later.')
    except Exception as e:
        logger.error(f'Unexpected error in get_yearly_heatmap: {str(e)}')
        raise fastapi.HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail='Failed to generate yearly heatmap')


@router.get('/worth', response_model=YearlyWorthResponse)
@limiter.limit(RATE_LIMITS["heavy"])
async def get_yearly_worth(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
    year: int = Query(datetime.now().year, ge=2000, le=2100, description='Year'),
    base_currency: str = Query('CZK', description='Currency to convert all amounts into'),
) -> YearlyWorthResponse:
    '''
    What the user owned on each day of the year: accounts with savings, and investments.
    data is null for a year with nothing recorded.
    '''
    try:
        return YearlyWorthResponse(
            data=yearly_worth(user['access_token'], user['user_id'], year, base_currency),
            success=True,
            message=f'Yearly worth for {year} retrieved successfully',
        )
    except ConnectionError as e:
        logger.error(f'Database connection failed: {str(e)}')
        raise fastapi.HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail='Database connection failed. Please try again later.')
    except Exception as e:
        logger.error(f'Unexpected error in get_yearly_worth: {str(e)}')
        raise fastapi.HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail='Failed to load what you own')

"""Requests and responses of the Investments page (/investments)."""

from datetime import date as Date
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from .base import T212MetricsData, T212MetricsPoint

IndexKey = Literal["all_world", "world", "sp500", "europe", "emerging", "pacific"]
Currency = Literal["AUD", "CAD", "CHF", "CZK", "EUR", "GBP", "PLN", "USD"]


class InvestmentHolding(BaseModel):
    """One holding, from Trading 212 or typed in by hand. Money is in InvestmentsData.currency."""
    key: str = Field(..., description='"t212:<ticker>" or "manual:<holding id>"')
    source: Literal["t212", "manual"]
    name: str
    ticker: str = Field(..., description="Short code to show; falls back to the name")
    isin: str | None = None
    quantity: float
    price: float = Field(..., description="Price of one piece now")
    value: float
    cost: float
    gain: float
    gain_pct: float | None = None
    moves_like: IndexKey = Field(..., description="The user's choice, or the app's guess")
    target_pct: float | None = Field(None, description="Percent of the portfolio, 0-100")


class InvestmentsT212(BaseModel):
    available: bool = Field(..., description="The Trading 212 feature is on for this user")
    connected: bool
    last_synced_at: str | None = None
    status: str | None = None


class InvestmentsData(BaseModel):
    currency: str
    total_value: float
    cash: float = Field(..., description="Uninvested cash at Trading 212; not in total_value")
    total_cost: float
    holdings: list[InvestmentHolding]
    t212: InvestmentsT212


class InvestmentsResponse(BaseModel):
    data: InvestmentsData
    success: bool
    message: str


class PerformancePoint(T212MetricsPoint):
    net_deposits: float | None = Field(None, description="Paid in up to that day; null until T212's deposits are fully read")
    cash: float | None = Field(None, description="Part of value that is uninvested cash at Trading 212")


class PerformanceData(T212MetricsData):
    """The Trading 212 metrics over both sources: synced and typed-in holdings together."""
    series: list[PerformancePoint] = Field(default_factory=list)  # type: ignore[assignment]


class PerformanceResponse(BaseModel):
    data: PerformanceData
    success: bool
    message: str


Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Ticker = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20)]


class HoldingPurchase(BaseModel):
    quantity: float = Field(..., gt=0, le=1e12, allow_inf_nan=False)
    price: float = Field(..., ge=0, le=1e12, allow_inf_nan=False, description="Paid for one piece, in the holding's currency")
    bought_on: Date


class HoldingUpdateRequest(BaseModel):
    """The whole holding: purchases left out are removed."""
    name: Name
    ticker: Ticker | None = None
    current_price: float = Field(..., ge=0, le=1e12, allow_inf_nan=False, description="Price of one piece today")
    moves_like: IndexKey | None = Field(None, description="Null = the app's guess")
    purchases: list[HoldingPurchase] = Field(..., min_length=1, max_length=500)


class HoldingCreateRequest(HoldingUpdateRequest):
    currency: Currency = Field(..., description="Currency of all its prices; can't be changed later")


class HoldingDetail(BaseModel):
    id: str
    name: str
    ticker: str | None = None
    currency: str
    current_price: float
    moves_like: IndexKey
    purchases: list[HoldingPurchase]


class HoldingDetailResponse(BaseModel):
    data: HoldingDetail
    success: bool
    message: str


class HoldingSetting(BaseModel):
    """Only the fields that are sent are changed; null clears one."""
    key: str = Field(..., min_length=1, max_length=100)
    target_pct: float | None = Field(None, ge=0, le=100, allow_inf_nan=False)
    moves_like: IndexKey | None = None


class HoldingSettingsRequest(BaseModel):
    holdings: list[HoldingSetting] = Field(..., min_length=1, max_length=500)


class MovesLikeData(BaseModel):
    moves_like: IndexKey


class MovesLikeResponse(BaseModel):
    data: MovesLikeData
    success: bool
    message: str


class InvestmentsSuccessResponse(BaseModel):
    success: bool
    message: str

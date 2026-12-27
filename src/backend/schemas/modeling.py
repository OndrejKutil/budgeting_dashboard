"""Request and response shapes of the Modeling tab."""

from typing import Literal

from pydantic import BaseModel, Field

from ..helper.stock_prices import SYMBOL_PATTERN

ModelCurrency = Literal["AUD", "CAD", "CHF", "CZK", "EUR", "GBP", "PLN", "USD"]


class ModelItem(BaseModel):
    symbol: str = Field(..., pattern=SYMBOL_PATTERN, description="Yahoo ticker, e.g. AAPL or VWCE.DE")
    amount: float = Field(..., gt=0, le=1_000_000_000, description="Money put into it, in the request's currency")


class ModelRequest(BaseModel):
    items: list[ModelItem] = Field(..., min_length=1, max_length=15)
    years: int = Field(5, ge=1, le=10)
    monthly: bool = Field(False, description="Buy in equal parts every month instead of all at the start")
    currency: ModelCurrency = "CZK"
    savings_rate: float | None = Field(
        None, ge=0, le=0.3, description="Yearly savings interest as a fraction; default depends on the currency"
    )


class ModelOutcome(BaseModel):
    values: list[float] = Field(..., description="Value at each month of `months`")
    paid: float
    yearly_return: float | None = Field(None, description="Fraction; null for periods under a year")
    worst_fall: float = Field(..., description="Fraction lost from a peak to the bottom")


class ModelStock(BaseModel):
    symbol: str
    name: str
    currency: str


class ModelData(BaseModel):
    currency: str
    months: list[str] = Field(..., description="YYYY-MM; the last one may still be running")
    monthly: bool
    limited_by: str | None = Field(None, description="Symbol whose short history made the period shorter")
    stocks: list[ModelStock]
    idea: ModelOutcome
    portfolio: ModelOutcome | None = Field(
        None, description="The idea's money split like what the user owns now; null without priced holdings"
    )
    left_out: list[str] = Field(default_factory=list, description="Holdings missing from the portfolio line")
    all_world: ModelOutcome | None = Field(None, description="The same money in an all-world index")
    savings: ModelOutcome = Field(..., description="The same money in a savings account")
    savings_rate: float


class ModelResponse(BaseModel):
    data: ModelData
    success: bool
    message: str


class StockMatch(BaseModel):
    symbol: str
    name: str
    exchange: str
    type: Literal["stock", "etf"]


class StockSearchResponse(BaseModel):
    data: list[StockMatch]
    success: bool
    message: str

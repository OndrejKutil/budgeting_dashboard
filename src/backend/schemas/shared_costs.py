from datetime import date as Date
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field

CostDirection = Literal["owed_to_me", "i_owe"]
PaybackDirection = Literal["received", "paid"]

# ================================================================================================
#                                   Requests
# ================================================================================================

class PersonRequest(BaseModel):
    person_name: str = Field(..., min_length=1, max_length=80, description="Name of the person")


class OwedCostRequest(BaseModel):
    """Something another person paid and the user owes."""
    person_id: str | None = Field(None, description="Person ID")
    person_name: str | None = Field(None, max_length=80, description="Name, for a person who may not exist yet")
    amount: Decimal = Field(..., gt=0, decimal_places=2, description="What the user owes")
    currency: str = Field(..., pattern=r"^[A-Z]{3}$", description="Currency of the debt")
    cost_date: Date = Field(..., description="When the other person paid")
    description: str | None = Field(None, max_length=200, description="What it was for")


class PaymentDetailsRequest(BaseModel):
    account: str = Field(..., min_length=1, max_length=60, description="Czech account number or IBAN")
    payee_name: str | None = Field(None, max_length=35, description="Name shown to the payer")


class PaybackExpense(BaseModel):
    """The expense to create for money the user paid back."""
    account_id_fk: str = Field(..., description="Account the money left from")
    category_id_fk: int = Field(..., description="Expense category")
    notes: str | None = Field(None, description="Transaction description")


class PaybackRequest(BaseModel):
    """
    Settle open costs with one person, oldest first. Linked to `transaction_id`, with a new
    `expense`, or with neither when it was only marked as paid.
    """
    person_id: str = Field(..., description="Person ID")
    direction: PaybackDirection = Field(..., description="received: they paid the user. paid: the user paid them")
    currency: str = Field(..., pattern=r"^[A-Z]{3}$", description="Currency of the costs it settles")
    amount: Decimal | None = Field(
        None, gt=0, decimal_places=2,
        description="How much was paid. Left out: everything open, or as much of it as the transaction covers",
    )
    paid_on: Date | None = Field(None, description="When it was paid; a linked transaction has its own date")
    shared_cost_ids: list[str] | None = Field(None, min_length=1, description="Only settle these costs")
    transaction_id: str | None = Field(None, description="Existing transaction the money moved in")
    expense: PaybackExpense | None = Field(None, description="Create this expense and link it (only for paid)")


# ================================================================================================
#                                   Responses
# ================================================================================================

class PersonData(BaseModel):
    person_id: str
    person_name: str


class SharedBalance(PersonData):
    """What is open with one person in one direction and one currency."""
    direction: CostDirection
    currency: str
    open_amount: float
    cost_count: int
    oldest_date: Date
    label: str = Field(..., description="Name of the cost when there is just one, else empty")


class SharedCurrencyTotal(BaseModel):
    currency: str
    owed_to_me: float
    people_owing: int
    i_owe: float
    people_owed: int
    paid_back_recently: float = Field(..., description="Received in the last 30 days")


class SharedOverviewData(BaseModel):
    people: list[PersonData] = Field(..., description="Everyone, by name")
    totals: list[SharedCurrencyTotal] = Field(..., description="Per currency, never converted")
    balances: list[SharedBalance]
    settled: list[PersonData] = Field(..., description="People with nothing open")
    last_settled_on: Date | None = Field(None, description="Latest payment of the settled people")


class SharedOverviewResponse(BaseModel):
    success: bool
    message: str
    data: SharedOverviewData


class OpenCostData(BaseModel):
    shared_cost_id: str
    direction: CostDirection
    currency: str
    amount: float
    open_amount: float
    cost_date: Date
    label: str
    notes: str | None = Field(None, description="Transaction notes, when the label is the merchant")
    category_id: int | None = None
    transaction_id: str | None = None
    transaction_amount: float | None = Field(None, description="What the user paid in total")


class PaybackData(BaseModel):
    payback_id: str
    direction: PaybackDirection
    currency: str
    amount: float
    paid_on: Date
    transaction_id: str | None = None
    account_name: str | None = Field(None, description="Account of the linked transaction")
    labels: list[str] = Field(..., description="Names of the costs it settled")


class PersonDetailData(PersonData):
    balances: list[SharedBalance]
    open_costs: list[OpenCostData] = Field(..., description="Newest first")
    history: list[PaybackData] = Field(..., description="Newest first")


class PersonDetailResponse(BaseModel):
    success: bool
    message: str
    data: PersonDetailData


class PersonResponse(BaseModel):
    success: bool
    message: str
    data: PersonData


class SharedCostsMessage(BaseModel):
    success: bool
    message: str


class PaymentDetailsData(BaseModel):
    iban: str
    payee_name: str | None = None


class PaymentDetailsResponse(BaseModel):
    success: bool
    message: str
    data: PaymentDetailsData | None = Field(None, description="Null until the user fills it in")


class PaymentRequestData(PersonData):
    amount: float
    currency: str
    payment_message: str
    payment_details: PaymentDetailsData | None = None
    spayd: str | None = Field(None, description="Text for the QR code; null without an account or for a currency banks don't take")


class PaymentRequestResponse(BaseModel):
    success: bool
    message: str
    data: PaymentRequestData


class CreatedPaybackData(BaseModel):
    payback_id: str
    amount: float
    currency: str
    transaction_id: str | None = None


class CreatedPaybackResponse(BaseModel):
    success: bool
    message: str
    data: CreatedPaybackData


class SuggestedCost(BaseModel):
    shared_cost_id: str
    label: str
    cost_date: Date
    open_amount: float


class PaybackSuggestion(PersonData):
    """One person whose open costs add up to exactly the given amount."""
    currency: str
    amount: float
    costs: list[SuggestedCost]


class PaybackSuggestionsResponse(BaseModel):
    success: bool
    message: str
    data: list[PaybackSuggestion]

from enum import Enum

"""
Definition of columns used in the database.
"""

# The income category a savings-fund withdrawal is recorded under. It is found by name: money taken
# out of a fund counts as income for the account, but never as money earned.
FUND_WITHDRAWAL_CATEGORY = "Savings Funds Withdrawal"

class TRANSACTIONS_COLUMNS(Enum):
    
    ID = "id_pk"
    USER_ID = "user_id_fk"
    ACCOUNT_ID = "account_id_fk"
    CATEGORY_ID = "category_id_fk"
    AMOUNT = "amount"
    DATE = "date"
    NOTES = "notes"
    CREATED_AT = "created_at"
    SAVINGS_FUND_ID = "savings_fund_id_fk"
    IMPORT_BATCH_ID = "import_batch_id_fk"
    MERCHANT = "merchant"
    LINKED_TRANSACTION_ID = "linked_transaction_id_fk"
    # Marked by the user: counts in totals, left out of averages, rates and comparisons.
    IS_ONE_OFF = "is_one_off"
    # Both kept up to date by the database (migration 20261222123015); never write them.
    SHARED_OFFSET = "shared_offset"
    COUNTED_AMOUNT = "counted_amount"

    def __str__(self):
        return self.value


# What budgets and analytics add up: the user's own part of a shared cost, and nothing for money
# that pays one back. Selected under the name `amount`, so the calculations need no second column.
# Balances and net worth use the plain amount, because that is what left the account.
COUNTED_AMOUNT_AS_AMOUNT = f"{TRANSACTIONS_COLUMNS.AMOUNT.value}:{TRANSACTIONS_COLUMNS.COUNTED_AMOUNT.value}"


class ACCOUNTS_COLUMNS(Enum):

    ID = "accounts_id_pk"
    USER_ID = "user_id_fk"
    NAME = "account_name"
    TYPE = "type"
    CURRENCY = "currency"
    IS_ACTIVE = "account_is_active"
    CREATED_AT = "created_at"
    GROUP_ID = "account_group_id_fk"

    def __str__(self):
        return self.value


class ACCOUNT_GROUPS_COLUMNS(Enum):

    ID = "account_groups_id_pk"
    USER_ID = "user_id_fk"
    NAME = "group_name"
    CREATED_AT = "created_at"

    def __str__(self):
        return self.value


class CATEGORIES_COLUMNS(Enum):

    ID = "categories_id_pk"
    NAME = "category_name"
    TYPE = "type"
    IS_ACTIVE = "is_active"
    CREATED_AT = "created_at"
    SPENDING_TYPE = "spending_type"
    ICON = "icon"
    USER_ID = "user_id_fk"

    def __str__(self):
        return self.value
    

class SAVINGS_FUNDS_COLUMNS(Enum):
    ID = "savings_funds_id_pk"
    USER_ID = "user_id_fk"
    TARGET_AMOUNT = "target_amount"
    NAME = "fund_name"
    IS_ACTIVE = "fund_is_active"
    CREATED_AT = "created_at"

    def __str__(self):
        return self.value
    
class BUDGET_COLUMNS(Enum):
    ID_PK = "id_pk"
    USER_ID_FK = "user_id_fk"
    MONTH = "month"
    YEAR = "year"
    PLAN_JSON = "plan_json"
    CREATED_AT = "created_at"
    UPDATED_AT = "updated_at"

    def __str__(self):
        return self.value


class RECURRING_COLUMNS(Enum):
    ID = "recurring_id_pk"
    USER_ID = "user_id_fk"
    ACCOUNT_ID = "account_id_fk"
    CATEGORY_ID = "category_id_fk"
    SAVINGS_FUND_ID = "savings_fund_id_fk"
    AMOUNT = "amount"
    CADENCE = "cadence"
    NEXT_DATE = "next_date"
    NOTES = "notes"
    IS_ACTIVE = "is_active"
    AUTO_POST = "auto_post"
    AMOUNT_MODE = "amount_mode"
    DATE_MODE = "date_mode"
    DATE_WINDOW_DAYS = "date_window_days"
    MATCH_KEYWORD = "match_keyword"
    CREATED_AT = "created_at"
    UPDATED_AT = "updated_at"

    def __str__(self):
        return self.value


class RECURRING_POSTINGS_COLUMNS(Enum):
    ID = "recurring_postings_id_pk"
    USER_ID = "user_id_fk"
    RECURRING_ID = "recurring_id_fk"
    TRANSACTION_ID = "transaction_id_fk"
    OCCURRENCE_DATE = "occurrence_date"
    POSTED_AT = "posted_at"
    ACKNOWLEDGED_AT = "acknowledged_at"
    SOURCE = "source"

    def __str__(self):
        return self.value


class DIVIDEND_PORTFOLIO_COLUMNS(Enum):
    ID_PK = "id_pk"
    USER_ID_FK = "user_id_fk"
    PORTFOLIO_VALUE = "portfolio_value"
    PORTFOLIO_JSON = "portfolio_json"
    CREATED_AT = "created_at"
    UPDATED_AT = "updated_at"

    def __str__(self):
        return self.value


class TAGS_COLUMNS(Enum):
    ID = "tags_id_pk"
    USER_ID = "user_id_fk"
    NAME = "tag_name"
    CREATED_AT = "created_at"

    def __str__(self):
        return self.value


class TRANSACTION_TAGS_COLUMNS(Enum):
    TRANSACTION_ID = "transaction_id_fk"
    TAG_ID = "tag_id_fk"
    USER_ID = "user_id_fk"

    def __str__(self):
        return self.value


class FEATURES_COLUMNS(Enum):
    ID = "features_id_pk"
    KEY = "feature_key"
    NAME = "feature_name"
    DESCRIPTION = "feature_description"
    IS_ACTIVE = "is_active"
    CREATED_AT = "created_at"

    def __str__(self):
        return self.value


class FEATURES_USERS_COLUMNS(Enum):
    ID = "features_users_id_pk"
    USER_ID = "user_id_fk"
    KEY = "feature_key"
    IS_ENABLED = "is_enabled"
    CREATED_AT = "created_at"
    UPDATED_AT = "updated_at"

    def __str__(self):
        return self.value


class T212_CONNECTION_COLUMNS(Enum):
    ID_PK = "id_pk"
    USER_ID_FK = "user_id_fk"
    CREDENTIALS_CIPHERTEXT = "credentials_ciphertext"
    KEY_VERSION = "key_version"
    ACCOUNT_CURRENCY = "account_currency"
    LAST_SYNCED_AT = "last_synced_at"
    LAST_SYNC_STATUS = "last_sync_status"
    LAST_SYNC_ERROR = "last_sync_error"
    CASH_FLOWS_CURSOR = "cash_flows_cursor"
    CASH_FLOWS_BACKFILLED_AT = "cash_flows_backfilled_at"
    ORDERS_CURSOR = "orders_cursor"
    ORDERS_BACKFILLED_AT = "orders_backfilled_at"
    ORDERS_ERROR = "orders_error"
    CREATED_AT = "created_at"
    UPDATED_AT = "updated_at"

    def __str__(self):
        return self.value


class T212_POSITIONS_COLUMNS(Enum):
    ID_PK = "id_pk"
    USER_ID_FK = "user_id_fk"
    TICKER = "ticker"
    QUANTITY = "quantity"
    AVERAGE_PRICE = "average_price"
    CURRENT_PRICE = "current_price"
    MARKET_VALUE = "market_value"
    UNREALISED_PNL = "unrealised_pnl"
    CURRENCY = "currency"
    INSTRUMENT_CURRENCY = "instrument_currency"
    INSTRUMENT_NAME = "instrument_name"
    INSTRUMENT_SHORT_NAME = "instrument_short_name"
    TOTAL_COST = "total_cost"
    FX_IMPACT = "fx_impact"
    ISIN = "isin"
    OPENED_AT = "opened_at"
    SYNCED_AT = "synced_at"

    def __str__(self):
        return self.value


class T212_VALUE_HISTORY_COLUMNS(Enum):
    ID_PK = "id_pk"
    USER_ID_FK = "user_id_fk"
    TOTAL_VALUE = "total_value"
    CASH_VALUE = "cash_value"
    INVESTED_VALUE = "invested_value"
    REALIZED_PNL = "realized_pnl"
    CURRENCY = "currency"
    SNAPSHOT_AT = "snapshot_at"
    CREATED_AT = "created_at"

    def __str__(self):
        return self.value


class T212_CASH_FLOWS_COLUMNS(Enum):
    ID_PK = "id_pk"
    USER_ID_FK = "user_id_fk"
    T212_REFERENCE = "t212_reference"
    TYPE = "type"
    AMOUNT = "amount"
    CURRENCY = "currency"
    OCCURRED_AT = "occurred_at"
    CREATED_AT = "created_at"

    def __str__(self):
        return self.value


class IMPORT_BATCHES_COLUMNS(Enum):
    ID = "import_batch_id_pk"
    USER_ID = "user_id_fk"
    ACCOUNT_ID = "account_id_fk"
    FILE_NAME = "file_name"
    PRESET = "preset"
    MAPPING_JSON = "mapping_json"
    ROW_COUNT = "row_count"
    DATE_FROM = "date_from"
    DATE_TO = "date_to"
    CREATED_AT = "created_at"
    SOURCE = "source"
    SOURCE_NAME = "source_name"
    STATUS = "status"

    def __str__(self):
        return self.value


class IMPORT_STAGED_ROWS_COLUMNS(Enum):
    ID = "staged_row_id_pk"
    BATCH_ID = "import_batch_id_fk"
    USER_ID = "user_id_fk"
    ACCOUNT_ID = "account_id_fk"
    CATEGORY_ID = "category_id_fk"
    SAVINGS_FUND_ID = "savings_fund_id_fk"
    DATE = "date"
    AMOUNT = "amount"
    NOTES = "notes"
    TAG_IDS = "tag_ids"

    def __str__(self):
        return self.value


class MERCHANT_ALIASES_COLUMNS(Enum):
    USER_ID = "user_id_fk"
    ALIAS_KEY = "alias_key"
    ALIAS = "alias"
    MERCHANT = "merchant"
    CREATED_AT = "created_at"

    def __str__(self):
        return self.value


class PEOPLE_COLUMNS(Enum):
    ID = "person_id_pk"
    USER_ID = "user_id_fk"
    NAME = "person_name"
    CREATED_AT = "created_at"

    def __str__(self):
        return self.value


class SHARED_COSTS_COLUMNS(Enum):
    ID = "shared_cost_id_pk"
    USER_ID = "user_id_fk"
    PERSON_ID = "person_id_fk"
    DIRECTION = "direction"
    AMOUNT = "amount"
    CURRENCY = "currency"
    DATE = "cost_date"
    DESCRIPTION = "description"
    TRANSACTION_ID = "transaction_id_fk"
    CREATED_AT = "created_at"

    def __str__(self):
        return self.value


class PAYBACKS_COLUMNS(Enum):
    ID = "payback_id_pk"
    USER_ID = "user_id_fk"
    PERSON_ID = "person_id_fk"
    DIRECTION = "direction"
    AMOUNT = "amount"
    CURRENCY = "currency"
    PAID_ON = "paid_on"
    TRANSACTION_ID = "transaction_id_fk"
    CREATED_AT = "created_at"

    def __str__(self):
        return self.value


class PAYBACK_ITEMS_COLUMNS(Enum):
    PAYBACK_ID = "payback_id_fk"
    SHARED_COST_ID = "shared_cost_id_fk"
    USER_ID = "user_id_fk"
    AMOUNT = "amount"

    def __str__(self):
        return self.value


class PAYMENT_DETAILS_COLUMNS(Enum):
    USER_ID = "user_id_fk"
    IBAN = "iban"
    PAYEE_NAME = "payee_name"
    UPDATED_AT = "updated_at"

    def __str__(self):
        return self.value


class HOLDINGS_COLUMNS(Enum):
    ID = "holding_id_pk"
    USER_ID = "user_id_fk"
    NAME = "holding_name"
    TICKER = "ticker"
    CURRENCY = "currency"
    CREATED_AT = "created_at"

    def __str__(self):
        return self.value


class HOLDING_PURCHASES_COLUMNS(Enum):
    ID = "purchase_id_pk"
    HOLDING_ID = "holding_id_fk"
    USER_ID = "user_id_fk"
    QUANTITY = "quantity"
    PRICE = "price"
    BOUGHT_ON = "bought_on"
    CREATED_AT = "created_at"

    def __str__(self):
        return self.value


class HOLDING_PRICES_COLUMNS(Enum):
    HOLDING_ID = "holding_id_fk"
    DATE = "price_date"
    USER_ID = "user_id_fk"
    PRICE = "price"

    def __str__(self):
        return self.value


class HOLDING_SETTINGS_COLUMNS(Enum):
    USER_ID = "user_id_fk"
    HOLDING_KEY = "holding_key"
    TARGET_PCT = "target_pct"
    MOVES_LIKE = "moves_like"
    UPDATED_AT = "updated_at"

    def __str__(self):
        return self.value


class T212_ORDERS_COLUMNS(Enum):
    ID = "order_id_pk"
    USER_ID = "user_id_fk"
    ISIN = "isin"
    TICKER = "ticker"
    INSTRUMENT_NAME = "instrument_name"
    SIDE = "side"
    QUANTITY = "quantity"
    PRICE = "price"
    PRICE_CURRENCY = "price_currency"
    TOTAL = "total"
    CURRENCY = "currency"
    FILLED_AT = "filled_at"
    SOURCE = "source"
    T212_REFERENCE = "t212_reference"
    CREATED_AT = "created_at"

    def __str__(self):
        return self.value

export type CostDirection = 'owed_to_me' | 'i_owe';

export interface SharedPerson {
  person_id: string;
  person_name: string;
}

/** What is open with one person in one direction and one currency. */
export interface SharedBalance extends SharedPerson {
  direction: CostDirection;
  currency: string;
  open_amount: number;
  cost_count: number;
  oldest_date: string;
  /** Name of the cost when there is just one, else empty. */
  label: string;
}

export interface SharedCurrencyTotal {
  currency: string;
  owed_to_me: number;
  people_owing: number;
  i_owe: number;
  people_owed: number;
  /** Received in the last 30 days. */
  paid_back_recently: number;
}

/** GET /shared-costs/ */
export interface SharedOverview {
  people: SharedPerson[];
  /** One entry per currency; debts are never converted. */
  totals: SharedCurrencyTotal[];
  balances: SharedBalance[];
  settled: SharedPerson[];
  last_settled_on: string | null;
}

export interface OpenCost {
  shared_cost_id: string;
  direction: CostDirection;
  currency: string;
  amount: number;
  open_amount: number;
  cost_date: string;
  label: string;
  notes: string | null;
  category_id: number | null;
  transaction_id: string | null;
  transaction_amount: number | null;
}

export interface Payback {
  payback_id: string;
  direction: 'received' | 'paid';
  currency: string;
  amount: number;
  paid_on: string;
  transaction_id: string | null;
  account_name: string | null;
  labels: string[];
}

/** GET /shared-costs/people/:id */
export interface SharedPersonDetail extends SharedPerson {
  balances: SharedBalance[];
  open_costs: OpenCost[];
  history: Payback[];
}

export interface PaymentDetails {
  iban: string;
  payee_name: string | null;
}

/** GET /shared-costs/people/:id/request */
export interface PaymentRequest extends SharedPerson {
  amount: number;
  currency: string;
  payment_message: string;
  /** Null until the user fills in an account. */
  payment_details: PaymentDetails | null;
  /** Text for the QR code; null without an account or for a currency banks don't take. */
  spayd: string | null;
}

/** One person whose open costs add up to exactly an incoming amount. */
export interface PaybackSuggestion extends SharedPerson {
  currency: string;
  amount: number;
  costs: { shared_cost_id: string; label: string; cost_date: string; open_amount: number }[];
}

export interface OwedCostRequest {
  person_id?: string;
  person_name?: string;
  amount: number;
  currency: string;
  cost_date: string;
  description?: string | null;
}

export interface PaybackRequest {
  person_id: string;
  direction: Payback['direction'];
  currency: string;
  amount?: number;
  paid_on?: string;
  shared_cost_ids?: string[];
  transaction_id?: string;
  expense?: { account_id_fk: string; category_id_fk: number; notes?: string | null };
}

# Affiliate payout service

This project is a small, runnable implementation of the payout rules in the assignment. It uses Node's built-in HTTP server and test runner, so there are no third-party runtime dependencies.

## Run it

Use Node.js 20 or later.

```bash
npm test
npm start
```

The server starts on `http://localhost:3000`. Amounts use paise (for example, `4000` means ₹40.00). Using integer minor units avoids floating-point rounding errors.

## Main endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/sales` | Add a pending sale |
| POST | `/jobs/advance-payouts` | Pay the 10% advance for every eligible sale |
| PATCH | `/sales/:saleId/reconciliation` | Reconcile a sale with `approved` or `rejected` |
| GET | `/users/:userId/summary` | Read balance, sales, ledger, and withdrawals |
| POST | `/withdrawals` | Start a withdrawal |
| PATCH | `/withdrawals/:withdrawalId/status` | Update a payout result |

Example sale:

```json
POST /sales
{ "userId": "john_doe", "brand": "brand_1", "earningPaise": 4000 }
```

Example reconciliation:

```json
PATCH /sales/sale_1/reconciliation
{ "status": "approved" }
```

Example withdrawal:

```json
POST /withdrawals
{ "userId": "john_doe", "amountPaise": 3600, "idempotencyKey": "withdrawal-2026-001" }
```

## Design

The ledger is the source of truth for a user's withdrawable balance. Credits are positive and debits are negative. A balance is the sum of entries marked `affectsWithdrawable`. Advance payments are recorded as audit entries but are not added to this balance because they have already been transferred to the user. Keeping immutable entries makes payout calculations auditable and makes a failed transfer a straightforward compensating entry instead of a destructive update.

Each sale records `advancePaidPaise` plus an advance-processed marker. The advance job only selects pending, unprocessed sales; a production version would lock the selected rows and create the advance ledger entry in the same database transaction. This is what prevents a repeated job from paying the same advance twice, including for a very small sale whose rounded 10% is zero.

During reconciliation, an approved sale credits `earning - advancePaid`. A rejected sale debits the advance that was already paid. This produces the assignment's final adjustment amount and handles the case where a user has other approved earnings available, while naturally preventing a withdrawal when the overall balance is negative.

Withdrawal creation needs an idempotency key. Retrying the same request returns the original withdrawal, avoiding duplicate payment-provider calls. A user may make one non-failed withdrawal every 24 hours. Failed, rejected, and cancelled payouts are reversed with a ledger credit and do not consume the cooldown: this follows the recovery requirement that the user can withdraw the returned amount again.

## Production schema and workflow

The proposed PostgreSQL schema is in [docs/schema.sql](docs/schema.sql), and the class design, relationships, transitions, and production workflow are in [docs/design.md](docs/design.md). In a deployed service, wrap these operations in transactions:

1. Claim pending sales with `SELECT ... FOR UPDATE SKIP LOCKED`, write advance entries, and update `advance_paid_paise` together.
2. Lock a sale before reconciliation, reject any second reconciliation, then write its final ledger entry.
3. Lock the user's current withdrawal state and balance before inserting a withdrawal debit.
4. Consume provider webhooks idempotently. On the first terminal failure only, write one reversal entry.

The local implementation stores records in memory to keep the assignment runnable without setup. Replacing `InMemoryStore` with SQL repositories leaves the service rules unchanged.

## Edge cases covered

- Re-running the advance job does not duplicate an advance.
- A sale cannot be reconciled twice.
- Rejection creates a negative adjustment for any advance already paid.
- A withdrawal cannot exceed the current balance and cannot be duplicated through a retried request.
- A failed, cancelled, or rejected payout receives exactly one reversal and can be retried.
- Money is represented as integer paise throughout.

# Low-level design

## Components

```text
HTTP API / scheduled job
          |
     PayoutService
      /     |      \
 Sale repo  Ledger repo  Withdrawal repo
      \     |      /
           Database
```

`PayoutService` owns the business rules. Repositories only load and persist records. This separation keeps payment policy testable without an HTTP server or database.

| Component | Responsibility |
| --- | --- |
| `Sale` | Captures earning, lifecycle status, and whether its advance was paid. |
| `LedgerEntry` | Immutable record of every balance change. |
| `Withdrawal` | Represents one payment-provider transfer attempt. |
| `PayoutService` | Runs advances, reconciles sales, and enforces withdrawal policy. |
| `InMemoryStore` | Demo repository; replace with transactional SQL repositories in production. |

## Entity relationships

```text
User 1 ─── * Sale
User 1 ─── * Withdrawal
User 1 ─── * LedgerEntry
Sale 0..1 ─── * LedgerEntry
Withdrawal 0..1 ─── * LedgerEntry
```

One sale normally produces at most two ledger entries: its 10% advance and its final approval credit or rejection debit. The advance entry is an audit record of money already transferred, so it does not affect the withdrawable balance. A withdrawal produces a debit and, only on a terminal failure, one reversal credit.

## Status transitions

```text
Sale:        pending ──> approved
                └─────> rejected

Withdrawal: initiated ──> processing ──> paid
                  └──────────────────> cancelled | rejected | failed
```

Sale statuses are terminal after reconciliation. Withdrawal failure statuses are terminal because the debit has been reversed; a retry is represented as a new withdrawal, not a transition back to `initiated`.

## Balance examples

For three ₹40 pending sales, the advance job records three ₹4 transfers. If one sale is rejected and two are approved, reconciliation writes `-₹4`, `+₹36`, and `+₹36` to the withdrawable ledger. Its balance is ₹68, exactly the final payout in the assignment. Including the three transferred advances, the user has received or is due ₹80 in total.

## Concurrency and idempotency

The in-memory demo runs synchronously. A production database implementation should use these safeguards:

- Advance worker: select pending, unpaid sales with row locks (`FOR UPDATE SKIP LOCKED`), then update the advance marker and insert its ledger entry in one transaction.
- Reconciliation: lock the sale and require `status = 'pending'` in the update condition. This makes duplicate admin requests harmlessly fail.
- Withdrawal: make `idempotency_key` unique. Lock the user’s relevant withdrawal rows and calculate balance from committed ledger entries before debiting.
- Provider callbacks: store the provider event ID with a unique constraint, then process status change and reversal in the same transaction.

## Failure handling

If the database transaction fails before commit, no advance marker or ledger entry persists. If the payment provider times out after a withdrawal is created, retain `initiated`/`processing` and reconcile it from provider callbacks rather than creating another transfer. A terminal provider failure writes a compensating ledger credit exactly once, keyed by the withdrawal ID. Monitoring should alert on long-lived non-terminal withdrawals and reconciliation jobs with repeated failures.

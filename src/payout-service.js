const { AppError } = require('./errors');

const ADVANCE_RATE = 0.10;
const WITHDRAWAL_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const PAYOUT_FAILURE_STATUSES = new Set(['cancelled', 'rejected', 'failed']);

class PayoutService {
  constructor(store, clock = () => new Date()) {
    this.store = store;
    this.clock = clock;
  }

  createSale(input) {
    const { userId, brand, earningPaise } = input;
    if (!userId || !brand || !Number.isSafeInteger(earningPaise) || earningPaise <= 0) {
      throw new AppError('userId, brand, and a positive integer earningPaise are required');
    }
    return this.store.addSale(input);
  }

  runAdvancePayouts() {
    const paid = [];
    for (const sale of this.store.sales.values()) {
      if (sale.status !== 'pending' || sale.advancePayoutProcessed) continue;
      const amountPaise = Math.floor(sale.earningPaise * ADVANCE_RATE);
      // The per-sale marker is written with the ledger record in a real DB transaction.
      sale.advancePaidPaise = amountPaise;
      sale.advancePayoutProcessed = true;
      this.store.addLedgerEntry({
        userId: sale.userId, saleId: sale.id, type: 'advance_paid', amountPaise,
        reference: `advance:${sale.id}`, affectsWithdrawable: false,
      });
      paid.push({ saleId: sale.id, amountPaise });
    }
    return paid;
  }

  reconcileSale(saleId, nextStatus) {
    if (!['approved', 'rejected'].includes(nextStatus)) {
      throw new AppError('Reconciliation status must be approved or rejected');
    }
    const sale = this.store.sales.get(saleId);
    if (!sale) throw new AppError('Sale not found', 404);
    if (sale.status !== 'pending') throw new AppError('Only pending sales can be reconciled', 409);

    sale.status = nextStatus;
    sale.reconciledAt = this.clock().toISOString();
    const amountPaise = nextStatus === 'approved'
      ? sale.earningPaise - sale.advancePaidPaise
      : -sale.advancePaidPaise;

    if (amountPaise !== 0) {
      this.store.addLedgerEntry({
        userId: sale.userId, saleId: sale.id,
        type: nextStatus === 'approved' ? 'approval_credit' : 'rejection_debit',
        amountPaise, reference: `reconcile:${sale.id}`,
      });
    }
    return { sale, finalAdjustmentPaise: amountPaise, withdrawableBalancePaise: this.balanceFor(sale.userId) };
  }

  balanceFor(userId) {
    return this.store.balanceFor(userId);
  }

  initiateWithdrawal({ userId, amountPaise, idempotencyKey }) {
    if (!userId || !Number.isSafeInteger(amountPaise) || amountPaise <= 0 || !idempotencyKey) {
      throw new AppError('userId, positive integer amountPaise, and idempotencyKey are required');
    }
    const existingId = this.store.idempotencyKeys.get(`withdrawal:${idempotencyKey}`);
    if (existingId) return this.store.findWithdrawal(existingId);

    const lastWithdrawal = this.store.latestWithdrawalFor(userId);
    const now = this.clock();
    if (lastWithdrawal && now - new Date(lastWithdrawal.initiatedAt) < WITHDRAWAL_COOLDOWN_MS) {
      throw new AppError('A withdrawal can be initiated only once every 24 hours', 429);
    }
    if (this.balanceFor(userId) < amountPaise) throw new AppError('Insufficient withdrawable balance', 409);

    const withdrawal = {
      id: this.store.nextId('withdrawal'), userId, amountPaise, status: 'initiated',
      idempotencyKey, initiatedAt: now.toISOString(), terminalAt: null,
    };
    this.store.withdrawals.set(withdrawal.id, withdrawal);
    this.store.idempotencyKeys.set(`withdrawal:${idempotencyKey}`, withdrawal.id);
    this.store.addLedgerEntry({
      userId, withdrawalId: withdrawal.id, type: 'withdrawal_debit', amountPaise: -amountPaise,
      reference: `withdrawal:${withdrawal.id}`,
    });
    return withdrawal;
  }

  updateWithdrawalStatus(withdrawalId, status) {
    if (!['processing', 'paid', ...PAYOUT_FAILURE_STATUSES].includes(status)) {
      throw new AppError('Unsupported withdrawal status');
    }
    const withdrawal = this.store.findWithdrawal(withdrawalId);
    if (withdrawal.status === status) return withdrawal;
    if (withdrawal.status === 'paid' || PAYOUT_FAILURE_STATUSES.has(withdrawal.status)) {
      throw new AppError('A terminal withdrawal cannot change status', 409);
    }
    withdrawal.status = status;
    if (PAYOUT_FAILURE_STATUSES.has(status)) {
      withdrawal.terminalAt = this.clock().toISOString();
      this.store.addLedgerEntry({
        userId: withdrawal.userId, withdrawalId: withdrawal.id, type: 'failed_withdrawal_reversal',
        amountPaise: withdrawal.amountPaise, reference: `withdrawal-reversal:${withdrawal.id}`,
      });
    }
    if (status === 'paid') withdrawal.terminalAt = this.clock().toISOString();
    return withdrawal;
  }

  userSummary(userId) {
    return {
      userId,
      withdrawableBalancePaise: this.balanceFor(userId),
      sales: [...this.store.sales.values()].filter((sale) => sale.userId === userId),
      ledger: this.store.entriesFor(userId),
      withdrawals: [...this.store.withdrawals.values()].filter((withdrawal) => withdrawal.userId === userId),
    };
  }
}

module.exports = { PayoutService, ADVANCE_RATE, WITHDRAWAL_COOLDOWN_MS };

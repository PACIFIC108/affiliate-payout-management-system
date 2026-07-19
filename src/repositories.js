const { AppError } = require('./errors');

class InMemoryStore {
  constructor() {
    this.sales = new Map();
    this.ledger = new Map();
    this.withdrawals = new Map();
    this.idempotencyKeys = new Map();
    this.sequence = 0;
  }

  nextId(prefix) {
    this.sequence += 1;
    return `${prefix}_${this.sequence}`;
  }

  addSale({ userId, brand, earningPaise }) {
    const sale = {
      id: this.nextId('sale'), userId, brand, earningPaise,
      status: 'pending', advancePaidPaise: 0, advancePayoutProcessed: false,
      createdAt: new Date().toISOString(), reconciledAt: null,
    };
    this.sales.set(sale.id, sale);
    return sale;
  }

  addLedgerEntry({ userId, saleId = null, withdrawalId = null, type, amountPaise, reference, affectsWithdrawable = true }) {
    const entry = {
      id: this.nextId('ledger'), userId, saleId, withdrawalId, type, amountPaise, reference,
      affectsWithdrawable, createdAt: new Date().toISOString(),
    };
    this.ledger.set(entry.id, entry);
    return entry;
  }

  balanceFor(userId) {
    return [...this.ledger.values()]
      .filter((entry) => entry.userId === userId && entry.affectsWithdrawable)
      .reduce((total, entry) => total + entry.amountPaise, 0);
  }

  entriesFor(userId) {
    return [...this.ledger.values()].filter((entry) => entry.userId === userId);
  }

  latestWithdrawalFor(userId) {
    return [...this.withdrawals.values()]
      .filter((withdrawal) => withdrawal.userId === userId)
      .filter((withdrawal) => !['cancelled', 'rejected', 'failed'].includes(withdrawal.status))
      .sort((a, b) => new Date(b.initiatedAt) - new Date(a.initiatedAt))[0];
  }

  findWithdrawal(id) {
    const withdrawal = this.withdrawals.get(id);
    if (!withdrawal) throw new AppError('Withdrawal not found', 404);
    return withdrawal;
  }
}

module.exports = { InMemoryStore };

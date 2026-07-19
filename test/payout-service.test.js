const test = require('node:test');
const assert = require('node:assert/strict');
const { InMemoryStore } = require('../src/repositories');
const { PayoutService } = require('../src/payout-service');

function fixedService(now = '2026-01-01T00:00:00.000Z') {
  let time = new Date(now);
  return {
    service: new PayoutService(new InMemoryStore(), () => time),
    advance: (milliseconds) => { time = new Date(time.getTime() + milliseconds); },
  };
}

test('advance job is idempotent and approved sale credits the remainder', () => {
  const { service } = fixedService();
  const sale = service.createSale({ userId: 'john_doe', brand: 'brand_1', earningPaise: 4000 });

  assert.deepEqual(service.runAdvancePayouts(), [{ saleId: sale.id, amountPaise: 400 }]);
  assert.deepEqual(service.runAdvancePayouts(), []);
  const outcome = service.reconcileSale(sale.id, 'approved');

  assert.equal(outcome.finalAdjustmentPaise, 3600);
  assert.equal(outcome.withdrawableBalancePaise, 3600);
});

test('rejected sale recovers its advance from the remaining balance', () => {
  const { service } = fixedService();
  const rejected = service.createSale({ userId: 'john_doe', brand: 'brand_1', earningPaise: 4000 });
  const approved = service.createSale({ userId: 'john_doe', brand: 'brand_2', earningPaise: 4000 });
  service.runAdvancePayouts();

  service.reconcileSale(rejected.id, 'rejected');
  const result = service.reconcileSale(approved.id, 'approved');

  assert.equal(result.withdrawableBalancePaise, 3200);
  assert.equal(result.finalAdjustmentPaise, 3600);
});

test('a failed withdrawal is reversed and can be retried', () => {
  const { service } = fixedService();
  const sale = service.createSale({ userId: 'john_doe', brand: 'brand_1', earningPaise: 10000 });
  service.runAdvancePayouts();
  service.reconcileSale(sale.id, 'approved');

  const first = service.initiateWithdrawal({ userId: 'john_doe', amountPaise: 9000, idempotencyKey: 'first' });
  assert.equal(service.balanceFor('john_doe'), 0);
  service.updateWithdrawalStatus(first.id, 'failed');
  assert.equal(service.balanceFor('john_doe'), 9000);

  const retry = service.initiateWithdrawal({ userId: 'john_doe', amountPaise: 9000, idempotencyKey: 'retry' });
  assert.notEqual(retry.id, first.id);
});

test('withdrawal idempotency and cooldown prevent duplicate transfers', () => {
  const { service, advance } = fixedService();
  const sale = service.createSale({ userId: 'john_doe', brand: 'brand_1', earningPaise: 10000 });
  service.runAdvancePayouts();
  service.reconcileSale(sale.id, 'approved');
  const first = service.initiateWithdrawal({ userId: 'john_doe', amountPaise: 5000, idempotencyKey: 'same-request' });

  assert.equal(service.initiateWithdrawal({ userId: 'john_doe', amountPaise: 5000, idempotencyKey: 'same-request' }).id, first.id);
  assert.throws(() => service.initiateWithdrawal({ userId: 'john_doe', amountPaise: 1000, idempotencyKey: 'new-request' }), /24 hours/);
  advance(24 * 60 * 60 * 1000);
  assert.equal(service.initiateWithdrawal({ userId: 'john_doe', amountPaise: 1000, idempotencyKey: 'next-day' }).amountPaise, 1000);
});

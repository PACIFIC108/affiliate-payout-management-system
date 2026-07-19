const http = require('node:http');
const { InMemoryStore } = require('./repositories');
const { PayoutService } = require('./payout-service');
const { AppError } = require('./errors');

function readBody(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}); } catch { reject(new AppError('Request body must be valid JSON')); }
    });
  });
}

function send(response, statusCode, body) {
  response.writeHead(statusCode, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

function createServer(service = new PayoutService(new InMemoryStore())) {
  return http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      const body = ['POST', 'PATCH'].includes(request.method) ? await readBody(request) : null;
      let result;
      if (request.method === 'POST' && url.pathname === '/sales') result = service.createSale(body);
      else if (request.method === 'POST' && url.pathname === '/jobs/advance-payouts') result = service.runAdvancePayouts();
      else if (request.method === 'PATCH' && /^\/sales\/[^/]+\/reconciliation$/.test(url.pathname)) result = service.reconcileSale(url.pathname.split('/')[2], body.status);
      else if (request.method === 'GET' && /^\/users\/[^/]+\/summary$/.test(url.pathname)) result = service.userSummary(url.pathname.split('/')[2]);
      else if (request.method === 'POST' && url.pathname === '/withdrawals') result = service.initiateWithdrawal(body);
      else if (request.method === 'PATCH' && /^\/withdrawals\/[^/]+\/status$/.test(url.pathname)) result = service.updateWithdrawalStatus(url.pathname.split('/')[2], body.status);
      else return send(response, 404, { error: 'Route not found' });
      send(response, 200, result);
    } catch (error) {
      send(response, error instanceof AppError ? error.statusCode : 500, { error: error.message || 'Internal server error' });
    }
  });
}

if (require.main === module) {
  const port = process.env.PORT || 3000;
  createServer().listen(port, () => console.log(`Payout service listening on port ${port}`));
}

module.exports = { createServer };

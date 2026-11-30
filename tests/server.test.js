import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/index.js';

test('Express server responds on /api/health and /api/parse on same origin', async () => {
  const app = createApp();
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });

  try {
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.parserMode, 'deterministic-regex');

    const parseRes = await fetch(`${baseUrl}/api/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript: 'Who owes me the most?' }),
    });
    assert.equal(parseRes.status, 200);
    const parseJson = await parseRes.json();
    assert.equal(parseJson.intent, 'query_top_debtor');

    const vachindiRes = await fetch(`${baseUrl}/api/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript: 'Ravi ki 500 udhaar, Sita nundi 200 vachindi.' }),
    });
    assert.equal(vachindiRes.status, 200);
    const vachindiJson = await vachindiRes.json();
    assert.equal(vachindiJson.transactions[0].type, 'credit');
    assert.equal(vachindiJson.transactions[1].type, 'payment');
    assert.equal(vachindiJson.transactions[1].amount, 200);

    const badCustomersRes = await fetch(`${baseUrl}/api/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript: 'Ravi account-lo 500 add cheyyi', customers: 'invalid' }),
    });
    assert.equal(badCustomersRes.status, 400);
    const badCustomersJson = await badCustomersRes.json();
    assert.match(badCustomersJson.error, /customers must be an array/i);

    const badJsonRes = await fetch(`${baseUrl}/api/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad-json',
    });
    assert.equal(badJsonRes.status, 400);
    assert.match(badJsonRes.headers.get('content-type') || '', /application\/json/i);
    const badJsonBody = await badJsonRes.json();
    assert.match(badJsonBody.error, /Invalid JSON/i);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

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
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

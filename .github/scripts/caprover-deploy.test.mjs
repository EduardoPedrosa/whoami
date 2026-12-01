import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deploy } from './caprover-deploy.mjs';
const config = { server: 'https://vps.example.ts.net:8443', app: 'test-api', token: 'never-log-this', image: 'ghcr.io/example/test:sha', revision: 'abc123' };
function harness(results) {
  const requests = [];
  const fetchImpl = async (url, options) => { requests.push({ url: String(url), ...options }); const data = results.shift(); if (data instanceof Error) throw data; return { ok: true, json: async () => data }; };
  return { requests, deps: { fetchImpl, onProgress: () => {} } };
}
const ok = data => ({ status: 100, data });
test('preserves private hostname and port, app-token auth, image and revision; waits for deployment', async () => {
  const h = harness([ok()]);
  await deploy(config, h.deps);
  assert.equal(h.requests[0].url, 'https://vps.example.ts.net:8443/api/v2/user/apps/appData/test-api');
  assert.equal(h.requests[0].headers['x-captain-app-token'], config.token);
  assert.equal(h.requests[0].redirect, 'error');
  assert.equal(h.requests.length, 1);
  const body = JSON.parse(h.requests[0].body);
  assert.deepEqual(JSON.parse(body.captainDefinitionContent), { schemaVersion: 2, imageName: config.image });
  assert.equal(body.gitHash, config.revision);
});
test('rejects API errors, build errors, asynchronous acknowledgements and network errors without exposing secrets', async () => {
  for (const results of [[{ status: 1106, description: config.token }], [{ status: 1109, description: 'build failed' }], [{ status: 101 }], [new Error(config.token)]]) {
    await assert.rejects(deploy(config, harness(results).deps), e => !e.message.includes(config.token));
  }
  await assert.rejects(deploy(config, { ...harness([]).deps, fetchImpl: async () => ({ ok: false, status: 403 }) }), /HTTP 403/);
});
test('connection timeouts reject the deploy rather than reporting success', async () => {
  const h = harness([new DOMException('Timed out', 'TimeoutError')]);
  await assert.rejects(deploy(config, h.deps), /Falha de conexão/);
});
test('uploads the existing tarball with multipart and no JSON content-type', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'caprover-deploy-'));
  try {
    const file = join(dir, 'deploy.tar'); await writeFile(file, 'synthetic-tar');
    const h = harness([ok()]);
    await deploy({ ...config, image: undefined, tarFile: file }, h.deps);
    assert.equal(h.requests[0].headers['content-type'], undefined);
    assert.equal(await h.requests[0].body.get('sourceFile').text(), 'synthetic-tar');
    assert.equal(h.requests[0].body.get('gitHash'), config.revision);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('validates configuration before contacting the server', async () => {
  for (const change of [{ token: '' }, { app: '../other' }, { server: 'http://example.test' }, { server: 'https://user:secret@example.test' }, { tarFile: 'also.tar' }, { image: undefined }]) {
    const h = harness([]); await assert.rejects(deploy({ ...config, ...change }, h.deps)); assert.equal(h.requests.length, 0);
  }
});

test('retries only explicit rate-limit rejections, respects Retry-After and has bounded attempts', async () => {
  let calls = 0; const waits = [];
  const fetchImpl = async () => ++calls === 1
    ? { ok: false, status: 429, headers: new Headers({ 'retry-after': '10' }) }
    : { ok: true, status: 200, json: async () => ok() };
  await deploy(config, { fetchImpl, pause: async ms => waits.push(ms), random: () => 0, onProgress: () => {} });
  assert.equal(calls, 2); assert.deepEqual(waits, [10_000]);
  calls = 0;
  await assert.rejects(deploy(config, { fetchImpl: async () => { calls++; return { ok: false, status: 429 }; }, pause: async () => {}, onProgress: () => {} }), /HTTP 429/);
  assert.equal(calls, 5);
  calls = 0;
  await assert.rejects(deploy(config, { fetchImpl: async () => { calls++; return { ok: false, status: 403 }; } }), /HTTP 403/);
  assert.equal(calls, 1);
});

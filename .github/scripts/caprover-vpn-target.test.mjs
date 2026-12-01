import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vpnHostEntry } from './caprover-vpn-target.mjs';
const valid = { server: 'https://captain.example.test', tailscaleIp: '100.93.35.36', clientId: 'example-client', audience: 'example-audience' };

test('routes only the CapRover hostname through Tailscale while preserving the HTTPS origin', () => {
  assert.equal(vpnHostEntry(valid), '100.93.35.36\tcaptain.example.test\n');
  assert.equal(vpnHostEntry({ ...valid, server: 'https://captain.example.test:8443/' }), '100.93.35.36\tcaptain.example.test\n');
});

test('fails before deployment when identity configuration is missing', () => {
  for (const field of Object.keys(valid)) assert.throws(() => vpnHostEntry({ ...valid, [field]: '' }), /Configure/);
});

test('rejects public addresses and hosts-file injection', () => {
  for (const tailscaleIp of ['72.60.66.144', '127.0.0.1', '100.63.1.1', '100.128.1.1', '100.93.35.36\n127.0.0.1 github.com', 'server-name']) {
    assert.throws(() => vpnHostEntry({ ...valid, tailscaleIp }));
  }
});

test('rejects invalid destinations and credential-bearing URLs without logging the input', () => {
  for (const server of ['not a URL', 'http://captain.example.test', 'https://user:secret@captain.example.test', 'https://captain.example.test/api', 'https://captain.example.test?secret=abc', 'https://captain.example.test#fragment', 'https://100.93.35.36']) {
    assert.throws(() => vpnHostEntry({ ...valid, server }), error => !error.message.includes(server) && !error.message.includes('secret'));
  }
});

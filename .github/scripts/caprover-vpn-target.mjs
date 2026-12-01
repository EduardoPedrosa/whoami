import { isIP } from 'node:net';
import { pathToFileURL } from 'node:url';

export function vpnHostEntry({ server, tailscaleIp, clientId, audience }) {
  for (const [name, value] of Object.entries({ CAPROVER_SERVER: server, CAPROVER_TAILSCALE_IP: tailscaleIp, TS_OIDC_CLIENT_ID: clientId, TS_OIDC_AUDIENCE: audience })) {
    if (typeof value !== 'string' || !value.trim()) throw new Error(`Configure ${name} no repositório antes de publicar.`);
  }
  if (isIP(tailscaleIp) !== 4) throw new Error('CAPROVER_TAILSCALE_IP deve ser o IPv4 Tailscale do servidor.');
  const [first, second] = tailscaleIp.split('.').map(Number);
  if (first !== 100 || second < 64 || second > 127) throw new Error('CAPROVER_TAILSCALE_IP deve pertencer à rede Tailscale 100.64.0.0/10.');
  let url;
  try { url = new URL(server); }
  catch { throw new Error('CAPROVER_SERVER deve ser uma URL HTTPS válida.'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/' || isIP(url.hostname)) {
    throw new Error('CAPROVER_SERVER deve usar o domínio HTTPS do painel, sem credenciais, caminho ou parâmetros.');
  }
  if (!/^[a-z0-9.-]+$/i.test(url.hostname)) throw new Error('Domínio inválido em CAPROVER_SERVER.');
  return `${tailscaleIp}\t${url.hostname}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.stdout.write(vpnHostEntry({ server: process.env.SERVER, tailscaleIp: process.env.CAPROVER_TAILSCALE_IP,
      clientId: process.env.TS_OIDC_CLIENT_ID, audience: process.env.TS_OIDC_AUDIENCE }));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

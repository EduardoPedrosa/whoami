import { openAsBlob } from 'node:fs';
import { pathToFileURL } from 'node:url';

export async function deploy({ server, app, token, image, tarFile, revision }, {
  fetchImpl = fetch, onProgress = console.log,
  pause = ms => new Promise(resolve => setTimeout(resolve, ms)), random = Math.random,
} = {}) {
  const url = new URL(server);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Endpoint HTTPS inválido.');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(app || '') || !token?.trim()) throw new Error('Configure o nome e o token do app.');
  if (Boolean(image) === Boolean(tarFile)) throw new Error('Informe uma imagem ou um arquivo tar.');
  const headers = { 'x-captain-app-token': token, 'x-namespace': 'captain' };
  const endpoint = new URL(`/api/v2/user/apps/appData/${encodeURIComponent(app)}`, url);
  async function request(target, options) {
    let response;
    for (let attempt = 0; attempt < 5; attempt++) {
      try { response = await fetchImpl(target, { ...options, redirect: 'error', signal: AbortSignal.timeout(600_000) }); }
      catch { throw new Error('Falha de conexão com o CapRover.'); }
      if (response.status !== 429 || attempt === 4) break;
      const retryAfter = response.headers?.get('retry-after');
      const seconds = Number(retryAfter);
      const requestedDelay = retryAfter ? (Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now()) : 0;
      const delay = Math.min(120_000, Math.max(5_000 * 2 ** attempt, Number.isFinite(requestedDelay) ? requestedDelay : 0)) + Math.floor(random() * 1_000);
      await response.body?.cancel();
      onProgress('Limite temporário do CapRover; aguardando antes de tentar novamente.');
      await pause(delay);
    }
    if (!response.ok) throw new Error(`CapRover recusou a requisição: HTTP ${response.status}.`);
    let result;
    try { result = await response.json(); } catch { throw new Error('Resposta inválida do CapRover.'); }
    if (result.status !== 100) throw new Error(`CapRover recusou a operação: status ${Number(result.status) || 'desconhecido'}.`);
    return result;
  }
  let body;
  if (image) {
    body = JSON.stringify({ captainDefinitionContent: JSON.stringify({ schemaVersion: 2, imageName: image }), gitHash: revision || '' });
    headers['content-type'] = 'application/json';
  } else {
    body = new FormData();
    body.set('sourceFile', await openAsBlob(tarFile), 'deploy.tar');
    body.set('gitHash', revision || '');
  }
  // Without detached=1, CapRover waits for scheduleDeployNewVersion and returns
  // status 100 only on completion. App tokens cannot read the admin build logs.
  onProgress('Enviando deploy ao CapRover e aguardando conclusão.');
  await request(endpoint, { method: 'POST', headers, body });
  onProgress('Deploy concluído pelo CapRover.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await deploy({ server: process.env.SERVER, app: process.env.APP, token: process.env.TOKEN,
      image: process.env.IMAGE_REF, tarFile: process.env.TAR_FILE, revision: process.env.GITHUB_SHA });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

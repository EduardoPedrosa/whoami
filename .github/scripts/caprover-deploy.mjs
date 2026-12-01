import { openAsBlob } from 'node:fs';
import { pathToFileURL } from 'node:url';

export async function deploy({ server, app, token, image, tarFile, revision }, {
  fetchImpl = fetch, pause = ms => new Promise(resolve => setTimeout(resolve, ms)),
  deadlineMs = 600_000, now = Date.now, onProgress = console.log,
} = {}) {
  const url = new URL(server);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Endpoint HTTPS inválido.');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(app || '') || !token?.trim()) throw new Error('Configure o nome e o token do app.');
  if (Boolean(image) === Boolean(tarFile)) throw new Error('Informe uma imagem ou um arquivo tar.');
  const headers = { 'x-captain-app-token': token, 'x-namespace': 'captain' };
  const endpoint = new URL(`/api/v2/user/apps/appData/${encodeURIComponent(app)}`, url);
  async function request(target, options) {
    let response;
    try { response = await fetchImpl(target, { ...options, redirect: 'error', signal: AbortSignal.timeout(120_000) }); }
    catch { throw new Error('Falha de conexão com o CapRover.'); }
    if (!response.ok) throw new Error(`CapRover recusou a requisição: HTTP ${response.status}.`);
    let result;
    try { result = await response.json(); } catch { throw new Error('Resposta inválida do CapRover.'); }
    if (![100, 101].includes(result.status)) throw new Error(`CapRover recusou a operação: status ${Number(result.status) || 'desconhecido'}.`);
    return result.data;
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
  const upload = new URL(endpoint); upload.searchParams.set('detached', '1');
  await request(upload, { method: 'POST', headers, body });
  onProgress('Deploy aceito pelo CapRover; aguardando conclusão.');
  const deadline = now() + deadlineMs;
  while (now() < deadline) {
    await pause(2_000);
    const data = await request(endpoint, { headers });
    if (typeof data?.isAppBuilding !== 'boolean' || typeof data?.isBuildFailed !== 'boolean') throw new Error('Estado de deploy inválido no CapRover.');
    if (!data.isAppBuilding) {
      if (data.isBuildFailed) throw new Error('O build/deploy falhou no CapRover. Consulte os logs do app.');
      onProgress('Deploy concluído pelo CapRover.');
      return;
    }
  }
  throw new Error('O CapRover não confirmou o deploy dentro do prazo.');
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

#!/usr/bin/env node
/**
 * Frotas 360 — Automação oficial de publicação de Release e upload do frotas360.apk no GitHub Releases
 *
 * Uso:
 *   npm run release:apk
 *   npm run release:apk -- --apk "C:\caminho\frotas360.apk" --repo "Mazenkaleq/frotas360"
 *
 * Autenticação suportada (em ordem de prioridade):
 *   1. Variável de ambiente GH_TOKEN ou GITHUB_TOKEN (Personal Access Token com escopo repo/contents:write)
 *   2. GitHub CLI (`gh`) autenticado (`gh auth login`)
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const cur = argv[i];
    if (cur.startsWith('--')) {
      const key = cur.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args[key] = next;
        i++;
      } else {
        args[key] = true;
      }
    }
  }
  return args;
}

function lerVersaoOficial() {
  const versionJsonPath = path.join(ROOT_DIR, 'public', 'version.json');
  const versionTsPath = path.join(ROOT_DIR, 'src', 'version.ts');

  const manifest = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8'));
  const versionTs = fs.readFileSync(versionTsPath, 'utf8');

  const matchBuildTs = versionTs.match(/APP_BUILD_ID\s*=\s*['"]([^'"]+)['"]/);
  const matchVerTs = versionTs.match(/APP_VERSION\s*=\s*['"]([^'"]+)['"]/);

  const version = String(manifest.version || matchVerTs?.[1] || '1.3.0').trim();
  const build = String(manifest.build || matchBuildTs?.[1] || '').trim();
  const apkFileName = String(manifest.apkFileName || 'frotas360.apk').trim();
  const releaseNotes = String(
    manifest.releaseNotes || `Release oficial Frotas 360 v${version} (${build}) com APK Android nativo.`
  ).trim();

  if (matchBuildTs?.[1] && matchBuildTs[1] !== build) {
    console.warn(
      `[Aviso] Divergência detectada: src/version.ts (${matchBuildTs[1]}) != public/version.json (${build}). Usando ${build}.`
    );
  }

  let repo = process.env.APK_RELEASE_REPO || 'Mazenkaleq/frotas360';
  if (typeof manifest.apkUrl === 'string') {
    const mRepo = manifest.apkUrl.match(/github\.com\/([^/]+\/[^/]+)\/releases\/download\/([^/]+)/i);
    if (mRepo && !process.env.APK_RELEASE_REPO) {
      repo = mRepo[1];
    }
  }

  const tag = `v${version}-${build}`;
  return { version, build, tag, apkFileName, releaseNotes, repo, manifest };
}

function localizarApkMaisRecente(apkExplicit) {
  const candidatos = [];
  if (apkExplicit) {
    candidatos.push(path.resolve(apkExplicit));
  }
  candidatos.push(
    path.join(os.tmpdir(), 'frotas360-release', 'frotas360.apk'),
    path.join(ROOT_DIR, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'),
    path.join(ROOT_DIR, 'public', 'download', 'frotas360.apk')
  );

  const existentes = candidatos
    .filter((p, idx, arr) => arr.indexOf(p) === idx && fs.existsSync(p))
    .map((p) => {
      const st = fs.statSync(p);
      return { path: p, size: st.size, mtimeMs: st.mtimeMs };
    })
    .filter((item) => item.size > 0);

  if (existentes.length === 0) {
    return null;
  }

  if (apkExplicit && fs.existsSync(path.resolve(apkExplicit))) {
    return existentes[0];
  }

  // Prioriza o arquivo mais recente entre temp/frotas360-release e android/.../app-debug.apk
  existentes.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return existentes[0];
}

function detectarTokenGithub() {
  const envToken = (process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '').trim();
  if (envToken) {
    return { modo: 'token', token: envToken };
  }

  try {
    const tokenGh = execFileSync('gh', ['auth', 'token'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    }).trim();
    if (tokenGh) {
      return { modo: 'gh-cli', token: tokenGh };
    }
  } catch {
    // gh não instalado ou não autenticado
  }

  return null;
}

async function githubApi(url, token, options = {}) {
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'Frotas360-Release-Publisher',
    ...(options.headers || {})
  };
  return fetch(url, { ...options, headers });
}

async function verificarVisibilidadeRepo(repo, token) {
  const res = await githubApi(`https://api.github.com/repos/${repo}`, token);
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Não foi possível consultar o repositório ${repo} (HTTP ${res.status}): ${body}`);
  }
  const data = await res.json();
  return {
    fullName: data.full_name,
    isPrivate: Boolean(data.private),
    visibility: data.visibility || (data.private ? 'private' : 'public'),
    htmlUrl: data.html_url
  };
}

async function garantirRelease(repo, tag, title, notes, token) {
  const getRes = await githubApi(
    `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`,
    token
  );
  if (getRes.ok) {
    const existing = await getRes.json();
    console.log(`[Release] Release existente encontrada: ${existing.html_url}`);
    return existing;
  }
  if (getRes.status !== 404) {
    const errText = await getRes.text();
    throw new Error(`Erro ao consultar tag ${tag} (HTTP ${getRes.status}): ${errText}`);
  }

  console.log(`[Release] Criando release ${tag} em ${repo}...`);
  const createRes = await githubApi(`https://api.github.com/repos/${repo}/releases`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tag_name: tag,
      name: title,
      body: notes,
      draft: false,
      prerelease: false,
      generate_release_notes: false
    })
  });

  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Falha ao criar release ${tag} (HTTP ${createRes.status}): ${errText}`);
  }

  const created = await createRes.json();
  console.log(`[Release] Release criada com sucesso: ${created.html_url}`);
  return created;
}

async function enviarAssetApk(repo, release, apkPath, apkFileName, token) {
  const existingAssets = Array.isArray(release.assets) ? release.assets : [];
  const assetAntigo = existingAssets.find(
    (a) => typeof a?.name === 'string' && a.name.toLowerCase() === apkFileName.toLowerCase()
  );

  if (assetAntigo?.id) {
    console.log(`[Upload] Substituindo asset anterior (${apkFileName}, id=${assetAntigo.id})...`);
    const delRes = await githubApi(
      `https://api.github.com/repos/${repo}/releases/assets/${assetAntigo.id}`,
      token,
      { method: 'DELETE' }
    );
    if (!delRes.ok && delRes.status !== 404) {
      const errText = await delRes.text();
      throw new Error(`Falha ao remover asset antigo (HTTP ${delRes.status}): ${errText}`);
    }
  }

  const stat = fs.statSync(apkPath);
  const sizeMb = (stat.size / (1024 * 1024)).toFixed(2);
  console.log(`[Upload] Enviando ${apkFileName} (${sizeMb} MB) para GitHub Releases...`);

  const uploadBase = String(release.upload_url || '').replace(/\{[^}]+\}$/, '');
  const uploadUrl = `${uploadBase}?name=${encodeURIComponent(apkFileName)}`;
  const stream = fs.createReadStream(apkPath);

  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Frotas360-Release-Publisher',
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Length': String(stat.size)
    },
    body: stream,
    duplex: 'half'
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text();
    throw new Error(`Falha no upload do APK (HTTP ${uploadRes.status}): ${errText}`);
  }

  const uploaded = await uploadRes.json();
  console.log(`[Upload] Concluído! Asset público: ${uploaded.browser_download_url}`);
  return uploaded;
}

async function validarDownloadPublico(publicUrl) {
  try {
    const res = await fetch(publicUrl, { method: 'HEAD', redirect: 'manual' });
    // GitHub Releases responde 302 (redirect para objects.githubusercontent.com) ou 200 quando público
    const ok = res.status === 200 || res.status === 301 || res.status === 302;
    return { ok, status: res.status };
  } catch (err) {
    return { ok: false, status: 0, error: err?.message || String(err) };
  }
}

async function main() {
  const args = parseArgs(process.argv);
  const info = lerVersaoOficial();
  const repo = args.repo || info.repo;
  const tag = args.tag || info.tag;
  const apkFileName = info.apkFileName;

  console.log(`=== Frotas 360 • Publicador de Release APK ===`);
  console.log(`Repositório : ${repo}`);
  console.log(`Tag/Build   : ${tag} (${info.build})`);
  console.log(`Asset       : ${apkFileName}`);

  const apkInfo = localizarApkMaisRecente(args.apk);
  if (!apkInfo) {
    console.error('[Erro] Nenhum arquivo APK encontrado nos caminhos esperados.');
    console.error('       Gere o APK Android ou informe --apk "C:\\caminho\\frotas360.apk".');
    process.exit(1);
  }
  console.log(
    `APK local   : ${apkInfo.path} (${(apkInfo.size / (1024 * 1024)).toFixed(2)} MB)`
  );

  const auth = detectarTokenGithub();
  if (!auth) {
    console.error('\n[Bloqueio de Autenticação] GitHub CLI (`gh`) não autenticado e GH_TOKEN/GITHUB_TOKEN não definidos.');
    console.error('Execute uma das opções abaixo no PowerShell e rode `npm run release:apk` novamente:\n');
    console.error('  Opção 1 (GitHub CLI):');
    console.error('    winget install --id GitHub.cli -e');
    console.error('    gh auth login --hostname github.com --git-protocol https --web');
    console.error('    npm run release:apk\n');
    console.error('  Opção 2 (Token direto na sessão PowerShell):');
    console.error('    $env:GITHUB_TOKEN = "ghp_SEU_TOKEN_COM_PERMISSAO_CONTENTS_WRITE"');
    console.error('    npm run release:apk\n');
    process.exit(2);
  }

  console.log(`Auth        : ${auth.modo}`);

  const repoMeta = await verificarVisibilidadeRepo(repo, auth.token);
  console.log(`Visibilidade: ${repoMeta.visibility.toUpperCase()}`);

  const release = await garantirRelease(
    repo,
    tag,
    `Frotas 360 v${info.version} (${info.build})`,
    info.releaseNotes,
    auth.token
  );

  const asset = await enviarAssetApk(repo, release, apkInfo.path, apkFileName, auth.token);
  const publicUrl = `https://github.com/${repo}/releases/download/${tag}/${apkFileName}`;
  const validacao = await validarDownloadPublico(publicUrl);

  console.log('\n=== Validação da URL Pública ===');
  console.log(`URL         : ${publicUrl}`);
  console.log(`HTTP Status : ${validacao.status} (${validacao.ok ? 'OK — acessível sem login' : 'BLOQUEADO / 404'})`);

  if (repoMeta.isPrivate || !validacao.ok) {
    console.warn('\n[ATENÇÃO] O repositório está PRIVADO ou bloqueou download anônimo!');
    console.warn(`Para que o QR Code baixe o APK no celular sem login no GitHub, confirme a visibilidade pública em:`);
    console.warn(`  https://github.com/${repo}/settings`);
    console.warn('(Ou publique em um repositório público dedicado passando --repo Mazenkaleq/frotas360-releases e atualize public/version.json).');
  } else {
    console.log('\n[SUCESSO] Release publicada e URL do QR Code validada com sucesso!');
    console.log(`Asset URL   : ${asset.browser_download_url}`);
  }
}

main().catch((err) => {
  console.error('\n[Erro na publicação da release]:', err?.message || err);
  process.exit(1);
});

import {
  APP_APK_FILENAME,
  APP_BUILD_ID,
  APP_DEFAULT_APK_URL,
  APP_NAME,
  APP_RELEASE_CHANNEL,
  APP_VERSION
} from '../version';

export interface ApkReleaseManifest {
  appName: string;
  version: string;
  build: string;
  channel: string;
  apkFileName: string;
  apkUrl: string;
  apkFallbackUrl: string;
  releaseNotes?: string;
  updatedAt?: string;
}

export type StatusDisponibilidadeApk = 'verificando' | 'disponivel' | 'rede_local' | 'indisponivel' | 'bloqueado_cors';

export type CodigoErroApk =
  | '404'
  | 'REPO_PRIVADO'
  | 'NO_SUCH_BUCKET'
  | 'ASSET_AUSENTE'
  | 'HTML_FALLBACK'
  | 'HTTP_ERROR'
  | 'REDE'
  | 'CORS'
  | 'MIXED_CONTENT_LAN'
  | 'URL_INVALIDA';

export interface ResultadoVerificacaoApk {
  url: string;
  status: StatusDisponibilidadeApk;
  httpStatus?: number;
  codigoErro?: CodigoErroApk;
  motivo: string;
  verificadoEm: string;
}

export type OrigemApk = 'principal' | 'fallback' | 'lan';

export const STORAGE_KEY_APK_LAN_URL = 'frotas360_apk_lan_url';

export interface ResolucaoDistribuicaoApk {
  manifest: ApkReleaseManifest;
  tagRelease: string;
  urlPrincipal: string;
  urlFallback: string;
  urlLan: string;
  urlAtiva: string;
  origemAtiva: OrigemApk;
  fallbackAutomatico: boolean;
  resultadoPrincipal: ResultadoVerificacaoApk;
  resultadoFallback: ResultadoVerificacaoApk | null;
  resultadoLan: ResultadoVerificacaoApk | null;
  resultadoAtivo: ResultadoVerificacaoApk;
}

export const CAMINHO_APK_LOCAL_ANDROID = 'android\\app\\build\\outputs\\apk\\debug\\app-debug.apk';

const PLACEHOLDER_PATTERN = /SEU-PROJETO|YOUR-PROJECT|EXAMPLE\.COM|<[^>]+>|192\.168\.x\.x/i;

/**
 * Identifica se a URL aponta para um endereço de rede local (Wi-Fi LAN / RFC1918 / localhost / mDNS .local).
 */
export function isUrlRedeLocalLan(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.lan')
    ) {
      return true;
    }
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
    const m172 = host.match(/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
    if (m172) {
      const segundoOcteto = Number(m172[1]);
      if (segundoOcteto >= 16 && segundoOcteto <= 31) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function lerUrlLanConfigurada(originAtual?: string): string {
  if (typeof window === 'undefined' || !window.localStorage) return '';
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_APK_LAN_URL);
    return normalizarUrlPublicaApk(raw, originAtual);
  } catch {
    return '';
  }
}

export function salvarUrlLanConfigurada(raw: string, originAtual?: string): string {
  const normalizada = normalizarUrlPublicaApk(raw, originAtual);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      if (normalizada) {
        window.localStorage.setItem(STORAGE_KEY_APK_LAN_URL, normalizada);
      } else {
        window.localStorage.removeItem(STORAGE_KEY_APK_LAN_URL);
      }
    } catch {}
  }
  return normalizada;
}

/**
 * Valida e normaliza uma URL direta de download de arquivo .apk.
 * Aceita apenas http(s):// apontando diretamente para um arquivo .apk (incluindo URLs LAN http://192.168.x.x:porta/frotas360.apk).
 * Rejeita file://, caminhos locais Windows (C:\...), placeholders e páginas HTML genéricas como a raiz de um repositório GitHub.
 */
export function normalizarUrlPublicaApk(raw: unknown, originAtual?: string): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  // Bloqueia caminhos locais, file://, javascript:, data: e placeholders
  if (
    /^file:/i.test(trimmed) ||
    /^[a-zA-Z]:[\\/]/.test(trimmed) ||
    /^\\\\/.test(trimmed) ||
    /^(javascript|data|blob):/i.test(trimmed) ||
    PLACEHOLDER_PATTERN.test(trimmed)
  ) {
    return '';
  }

  let candidata = trimmed;
  if (trimmed.startsWith('/')) {
    const originBase =
      originAtual ||
      (typeof window !== 'undefined' && /^https?:\/\//i.test(window.location.origin)
        ? window.location.origin
        : 'https://frotas360.vercel.app');
    if (!/^https?:\/\//i.test(originBase)) return '';
    candidata = `${originBase.replace(/\/+$/, '')}${trimmed}`;
  }

  try {
    const parsed = new URL(candidata);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }

    const hostLower = parsed.hostname.toLowerCase();
    const pathLower = parsed.pathname.toLowerCase();

    // Em URLs do GitHub, exige obrigatoriamente caminho direto de download de asset .apk (/releases/download/.../*.apk)
    // Nunca aceita a raiz do repositório (ex.: https://github.com/Mazenkaleq/frotas360)
    if (hostLower === 'github.com' || hostLower === 'www.github.com') {
      if (!/^\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/[^/]+\.apk$/i.test(parsed.pathname)) {
        return '';
      }
      return parsed.toString();
    }

    // Se for servidor local LAN e o operador informou apenas http://192.168.x.x:porta/, completa com /frotas360.apk
    if (isUrlRedeLocalLan(parsed.toString()) && (pathLower === '' || pathLower === '/')) {
      parsed.pathname = `/${APP_APK_FILENAME}`;
      return parsed.toString();
    }

    // Exige que o caminho termine diretamente em .apk para garantir link direto de download
    if (!pathLower.endsWith('.apk')) {
      return '';
    }

    return parsed.toString();
  } catch {
    return '';
  }
}

/**
 * Garante estritamente uma URL direta e completa do arquivo .apk para codificação em QR Code e links de download.
 * Prioriza a URL informada (ex.: LAN http://192.168.x.x:porta/frotas360.apk ou asset da release),
 * rejeitando sempre URLs raiz de repositório ou páginas HTML, com fallback garantido para APP_DEFAULT_APK_URL.
 */
export function obterUrlDiretaApkParaQrCode(
  candidata: unknown,
  originAtual?: string
): string {
  return (
    normalizarUrlPublicaApk(candidata, originAtual) ||
    normalizarUrlPublicaApk(APP_DEFAULT_APK_URL, originAtual) ||
    APP_DEFAULT_APK_URL
  );
}

export function extrairInfoGithubRelease(
  url: string
): { owner: string; repo: string; tag: string; assetName: string } | null {
  const match = url
    .trim()
    .match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/([^?#]+)/i);
  if (!match) return null;
  return {
    owner: match[1],
    repo: match[2],
    tag: decodeURIComponent(match[3]),
    assetName: decodeURIComponent(match[4])
  };
}

export function obterRotuloOrigemApk(url: string, origem: OrigemApk): string {
  if (!url) {
    if (origem === 'lan') return 'Wi-Fi Local (LAN)';
    return origem === 'fallback' ? 'Link Fallback' : 'Release Oficial';
  }
  if (isUrlRedeLocalLan(url) || origem === 'lan') return 'Wi-Fi Local (LAN)';
  if (/github\.com/i.test(url)) return 'GitHub Releases';
  if (/supabase\.co/i.test(url)) return 'Supabase Storage';
  if (/r2\.dev|cloudflare/i.test(url)) return 'Cloudflare R2';
  if (/amazonaws\.com/i.test(url)) return 'Amazon S3';
  return origem === 'fallback' ? 'Espelho Alternativo' : 'Host Oficial';
}

function criarTimeoutSignal(ms: number): AbortSignal | undefined {
  if (typeof AbortSignal !== 'undefined' && typeof (AbortSignal as any).timeout === 'function') {
    return (AbortSignal as any).timeout(ms);
  }
  return undefined;
}

async function inspecionarCorpoErroRemoto(
  url: string,
  httpStatusInicial: number
): Promise<{ codigoErro: CodigoErroApk; motivo: string }> {
  try {
    const resGet = await fetch(url, {
      method: 'GET',
      headers: { Range: 'bytes=0-1023' },
      cache: 'no-store',
      signal: criarTimeoutSignal(5000)
    });
    const texto = (await resGet.text()).slice(0, 1024);
    if (/NoSuchBucket|Bucket not found/i.test(texto)) {
      return {
        codigoErro: 'NO_SUCH_BUCKET',
        motivo: `Bucket de armazenamento não encontrado no host remoto (NoSuchBucket / HTTP ${resGet.status}).`
      };
    }
    if (/NoSuchKey|Object not found|not_found/i.test(texto) || resGet.status === 404 || resGet.status === 410) {
      return {
        codigoErro: '404',
        motivo: `Arquivo APK não encontrado no endereço configurado (HTTP ${resGet.status}).`
      };
    }
  } catch {
    // Se GET parcial não puder ler o corpo, classifica pelo status HTTP inicial
  }

  if (httpStatusInicial === 404 || httpStatusInicial === 410) {
    return {
      codigoErro: '404',
      motivo: `Arquivo APK não encontrado no host remoto (HTTP ${httpStatusInicial}).`
    };
  }
  if (httpStatusInicial === 400) {
    return {
      codigoErro: 'NO_SUCH_BUCKET',
      motivo: 'O host remoto recusou o caminho do arquivo (HTTP 400 / bucket ou objeto inexistente).'
    };
  }
  return {
    codigoErro: 'HTTP_ERROR',
    motivo: `O host remoto retornou erro HTTP ${httpStatusInicial} ao verificar o APK.`
  };
}

/**
 * Executa checagem leve de disponibilidade da URL de download do APK:
 * - Para GitHub Releases: consulta a API pública de tags/assets (suporta CORS sem falso positivo).
 * - Para demais hosts HTTP(S): usa HEAD com fallback para GET parcial (Range) e detecção de 404 / NoSuchBucket / HTML.
 */
export async function verificarDisponibilidadeUrlApk(url: string): Promise<ResultadoVerificacaoApk> {
  const verificadoEm = new Date().toISOString();
  const urlValida = normalizarUrlPublicaApk(url);

  if (!urlValida) {
    return {
      url,
      status: 'indisponivel',
      codigoErro: 'URL_INVALIDA',
      motivo: 'URL de download inválida ou vazia.',
      verificadoEm
    };
  }

  const ehLan = isUrlRedeLocalLan(urlValida);
  const paginaEhHttps =
    typeof window !== 'undefined' && window.location?.protocol === 'https:';
  const urlEhHttp = urlValida.toLowerCase().startsWith('http://');

  // Em painel HTTPS (ex.: Vercel) apontando para servidor HTTP local na LAN (http://192.168.x.x:porta/...),
  // o navegador bloqueia fetch() por Mixed Content/Private Network Access, mas o QR Code funciona
  // perfeitamente no celular conectado ao mesmo Wi-Fi. Não gerar falso bloqueio!
  if (ehLan && paginaEhHttps && urlEhHttp) {
    return {
      url: urlValida,
      status: 'rede_local',
      codigoErro: 'MIXED_CONTENT_LAN',
      motivo: 'URL da rede local (Wi-Fi LAN) pronta no QR Code. Escaneie no celular conectado ao mesmo Wi-Fi.',
      verificadoEm
    };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false && !ehLan) {
    return {
      url: urlValida,
      status: 'indisponivel',
      codigoErro: 'REDE',
      motivo: 'Dispositivo sem conexão com a internet para validar o link remoto.',
      verificadoEm
    };
  }

  // 1. Verificação dedicada para GitHub Releases via API oficial (com CORS nativo)
  const ghInfo = extrairInfoGithubRelease(urlValida);
  if (ghInfo) {
    try {
      const apiUrl = `https://api.github.com/repos/${ghInfo.owner}/${ghInfo.repo}/releases/tags/${encodeURIComponent(ghInfo.tag)}`;
      const res = await fetch(apiUrl, {
        headers: { Accept: 'application/vnd.github+json' },
        cache: 'no-store',
        signal: criarTimeoutSignal(6000)
      });

      if (res.status === 404) {
        // Distingue repositório privado (que retorna 404 para qualquer consulta sem login)
        // de release ainda não publicada em repositório público.
        let repoPrivado = false;
        try {
          const resRepo = await fetch(`https://api.github.com/repos/${ghInfo.owner}/${ghInfo.repo}`, {
            headers: { Accept: 'application/vnd.github+json' },
            cache: 'no-store',
            signal: criarTimeoutSignal(4000)
          });
          if (resRepo.status === 404) {
            repoPrivado = true;
          }
        } catch {}

        if (repoPrivado) {
          return {
            url: urlValida,
            status: 'indisponivel',
            httpStatus: 404,
            codigoErro: 'REPO_PRIVADO',
            motivo: `Repositório ${ghInfo.owner}/${ghInfo.repo} está privado no GitHub (exige visibilidade Pública para download sem login pelo QR Code no celular).`,
            verificadoEm
          };
        }

        return {
          url: urlValida,
          status: 'indisponivel',
          httpStatus: 404,
          codigoErro: '404',
          motivo: `Release ${ghInfo.tag} ainda não foi publicada no GitHub Releases (HTTP 404).`,
          verificadoEm
        };
      }

      if (res.ok) {
        const data = await res.json();
        const assets = Array.isArray(data?.assets) ? data.assets : [];
        const assetEncontrado = assets.some(
          (a: any) => typeof a?.name === 'string' && a.name.toLowerCase() === ghInfo.assetName.toLowerCase()
        );

        if (assetEncontrado) {
          return {
            url: urlValida,
            status: 'disponivel',
            httpStatus: 200,
            motivo: `Arquivo ${ghInfo.assetName} confirmado na release ${ghInfo.tag}.`,
            verificadoEm
          };
        }

        return {
          url: urlValida,
          status: 'indisponivel',
          httpStatus: 404,
          codigoErro: 'ASSET_AUSENTE',
          motivo: `A release ${ghInfo.tag} existe, mas o arquivo ${ghInfo.assetName} ainda não foi anexado.`,
          verificadoEm
        };
      }

      if (res.status === 403 || res.status === 429) {
        return {
          url: urlValida,
          status: 'bloqueado_cors',
          httpStatus: res.status,
          codigoErro: 'CORS',
          motivo: `Limite temporário da API do GitHub (HTTP ${res.status}). Teste o link diretamente.`,
          verificadoEm
        };
      }

      return {
        url: urlValida,
        status: 'indisponivel',
        httpStatus: res.status,
        codigoErro: 'HTTP_ERROR',
        motivo: `Falha ao consultar release no GitHub (HTTP ${res.status}).`,
        verificadoEm
      };
    } catch {
      return {
        url: urlValida,
        status: 'indisponivel',
        codigoErro: 'REDE',
        motivo: 'Erro de rede ou timeout ao consultar o GitHub Releases.',
        verificadoEm
      };
    }
  }

  // 2. Verificação HTTP(S) direta: HEAD primeiro, com fallback para GET parcial (Range)
  try {
    const resHead = await fetch(urlValida, {
      method: 'HEAD',
      cache: 'no-store',
      signal: criarTimeoutSignal(6000)
    });

    if (resHead.ok) {
      const contentType = (resHead.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html')) {
        return {
          url: urlValida,
          status: 'indisponivel',
          httpStatus: resHead.status,
          codigoErro: 'HTML_FALLBACK',
          motivo: 'O endereço respondeu com página HTML em vez de um arquivo binário APK.',
          verificadoEm
        };
      }

      return {
        url: urlValida,
        status: 'disponivel',
        httpStatus: resHead.status,
        motivo: 'Arquivo APK verificado e disponível para download.',
        verificadoEm
      };
    }

    if (resHead.status !== 405) {
      const detalhe = await inspecionarCorpoErroRemoto(urlValida, resHead.status);
      return {
        url: urlValida,
        status: 'indisponivel',
        httpStatus: resHead.status,
        codigoErro: detalhe.codigoErro,
        motivo: detalhe.motivo,
        verificadoEm
      };
    }
  } catch {
    // Continua para tentativa com GET parcial (Range)
  }

  try {
    const resGet = await fetch(urlValida, {
      method: 'GET',
      headers: { Range: 'bytes=0-127' },
      cache: 'no-store',
      signal: criarTimeoutSignal(6000)
    });

    if (resGet.ok || resGet.status === 206) {
      const contentType = (resGet.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html')) {
        return {
          url: urlValida,
          status: 'indisponivel',
          httpStatus: resGet.status,
          codigoErro: 'HTML_FALLBACK',
          motivo: 'O endereço respondeu com página HTML em vez de um arquivo binário APK.',
          verificadoEm
        };
      }

      return {
        url: urlValida,
        status: 'disponivel',
        httpStatus: resGet.status,
        motivo: 'Arquivo APK verificado via requisição parcial e pronto para download.',
        verificadoEm
      };
    }

    const textoErro = (await resGet.text()).slice(0, 1024);
    if (/NoSuchBucket|Bucket not found/i.test(textoErro)) {
      return {
        url: urlValida,
        status: 'indisponivel',
        httpStatus: resGet.status,
        codigoErro: 'NO_SUCH_BUCKET',
        motivo: `Bucket de armazenamento não encontrado no host remoto (NoSuchBucket / HTTP ${resGet.status}).`,
        verificadoEm
      };
    }

    return {
      url: urlValida,
      status: 'indisponivel',
      httpStatus: resGet.status,
      codigoErro: resGet.status === 404 || resGet.status === 410 ? '404' : 'HTTP_ERROR',
      motivo:
        resGet.status === 404 || resGet.status === 410
          ? `Arquivo APK não encontrado no endereço configurado (HTTP ${resGet.status}).`
          : `O host remoto retornou HTTP ${resGet.status} ao verificar o APK.`,
      verificadoEm
    };
  } catch {
    if (ehLan) {
      return {
        url: urlValida,
        status: 'rede_local',
        codigoErro: 'CORS',
        motivo: 'Servidor local (Wi-Fi LAN) sem cabeçalho CORS para pré-checagem, mas o link direto e o QR Code funcionam no celular na mesma rede Wi-Fi.',
        verificadoEm
      };
    }
    return {
      url: urlValida,
      status: 'bloqueado_cors',
      codigoErro: 'CORS',
      motivo: 'Não foi possível validar automaticamente devido à política CORS ou bloqueio de rede no host.',
      verificadoEm
    };
  }
}

export async function carregarManifestoApk(originAtual?: string): Promise<ApkReleaseManifest> {
  const envApkUrl = normalizarUrlPublicaApk((import.meta as any)?.env?.VITE_APK_URL, originAtual);
  const envFallbackUrl = normalizarUrlPublicaApk((import.meta as any)?.env?.VITE_APK_FALLBACK_URL, originAtual);

  const manifestBase: ApkReleaseManifest = {
    appName: APP_NAME,
    version: APP_VERSION,
    build: APP_BUILD_ID,
    channel: APP_RELEASE_CHANNEL,
    apkFileName: APP_APK_FILENAME,
    apkUrl: envApkUrl || APP_DEFAULT_APK_URL,
    apkFallbackUrl: envFallbackUrl || ''
  };

  try {
    const res = await fetch(`/version.json?nocache=${Date.now()}`, {
      cache: 'no-store',
      signal: criarTimeoutSignal(5000)
    });
    if (!res.ok) return manifestBase;

    const data = await res.json();
    const version = typeof data?.version === 'string' && data.version.trim() ? data.version.trim() : manifestBase.version;
    const build = typeof data?.build === 'string' && data.build.trim() ? data.build.trim() : manifestBase.build;
    const channel = typeof data?.channel === 'string' && data.channel.trim() ? data.channel.trim() : manifestBase.channel;
    const apkFileName =
      typeof data?.apkFileName === 'string' && data.apkFileName.trim()
        ? data.apkFileName.trim()
        : manifestBase.apkFileName;

    const apkUrlJson = normalizarUrlPublicaApk(data?.apkUrl, originAtual);
    const apkFallbackJson = normalizarUrlPublicaApk(data?.apkFallbackUrl, originAtual);

    return {
      appName: APP_NAME,
      version,
      build,
      channel,
      apkFileName,
      apkUrl: apkUrlJson || envApkUrl || APP_DEFAULT_APK_URL,
      apkFallbackUrl: apkFallbackJson || envFallbackUrl || '',
      releaseNotes: typeof data?.releaseNotes === 'string' ? data.releaseNotes.trim() : undefined,
      updatedAt: typeof data?.updatedAt === 'string' ? data.updatedAt.trim() : undefined
    };
  } catch {
    return manifestBase;
  }
}

/**
 * Carrega o manifesto oficial (public/version.json + src/version.ts),
 * valida a URL principal e o fallback em paralelo e escolhe de forma transparente
 * a melhor origem disponível para o QR Code e download direto.
 */
export async function resolverDistribuicaoApk(
  originAtual?: string,
  urlLanOverride?: string
): Promise<ResolucaoDistribuicaoApk> {
  const manifest = await carregarManifestoApk(originAtual);
  const urlPrincipal = obterUrlDiretaApkParaQrCode(manifest.apkUrl, originAtual);
  const urlFallbackNormalizada = normalizarUrlPublicaApk(manifest.apkFallbackUrl, originAtual);
  const urlFallback =
    urlFallbackNormalizada && urlFallbackNormalizada !== urlPrincipal ? urlFallbackNormalizada : '';
  const urlLanSalva =
    normalizarUrlPublicaApk(urlLanOverride, originAtual) ||
    lerUrlLanConfigurada(originAtual) ||
    normalizarUrlPublicaApk((import.meta as any)?.env?.VITE_APK_LAN_URL, originAtual);
  const urlLan =
    urlLanSalva && urlLanSalva !== urlPrincipal && urlLanSalva !== urlFallback ? urlLanSalva : '';

  const ghInfo = extrairInfoGithubRelease(urlPrincipal);
  const tagRelease = ghInfo?.tag || `v${manifest.version}-${manifest.build}`;

  const [resultadoPrincipal, resultadoFallback, resultadoLan] = await Promise.all([
    verificarDisponibilidadeUrlApk(urlPrincipal),
    urlFallback ? verificarDisponibilidadeUrlApk(urlFallback) : Promise.resolve(null),
    urlLan ? verificarDisponibilidadeUrlApk(urlLan) : Promise.resolve(null)
  ]);

  const statusUtil = (st?: StatusDisponibilidadeApk) =>
    st === 'disponivel' || st === 'rede_local';

  let origemAtiva: OrigemApk = 'principal';
  let fallbackAutomatico = false;
  const lanExplicitaAgora = Boolean(normalizarUrlPublicaApk(urlLanOverride, originAtual));

  // Quando o operador configura uma URL LAN (http://192.168.x.x:porta/frotas360.apk), prioriza a LAN;
  // caso contrário, codifica diretamente a URL do asset na release publicada (urlPrincipal).
  if (urlLan && resultadoLan && (statusUtil(resultadoLan.status) || resultadoLan.status === 'bloqueado_cors')) {
    origemAtiva = 'lan';
    fallbackAutomatico = !lanExplicitaAgora;
  } else if (statusUtil(resultadoPrincipal.status)) {
    origemAtiva = 'principal';
  } else if (resultadoFallback && statusUtil(resultadoFallback.status)) {
    origemAtiva = 'fallback';
    fallbackAutomatico = true;
  } else if (resultadoPrincipal.status === 'bloqueado_cors') {
    origemAtiva = 'principal';
  } else if (resultadoFallback && resultadoFallback.status === 'bloqueado_cors') {
    origemAtiva = 'fallback';
    fallbackAutomatico = true;
  } else {
    origemAtiva = 'principal';
  }

  const urlAtiva = obterUrlDiretaApkParaQrCode(
    origemAtiva === 'lan' && urlLan
      ? urlLan
      : origemAtiva === 'fallback' && urlFallback
      ? urlFallback
      : urlPrincipal,
    originAtual
  );

  const resultadoAtivo =
    origemAtiva === 'lan' && resultadoLan
      ? resultadoLan
      : origemAtiva === 'fallback' && resultadoFallback
      ? resultadoFallback
      : resultadoPrincipal;

  return {
    manifest,
    tagRelease,
    urlPrincipal,
    urlFallback,
    urlLan,
    urlAtiva,
    origemAtiva,
    fallbackAutomatico,
    resultadoPrincipal,
    resultadoFallback,
    resultadoLan,
    resultadoAtivo
  };
}

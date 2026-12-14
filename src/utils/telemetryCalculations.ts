import { RouteMatchingService } from '../services/routeMatchingService';
import { calcularDistanciaMetros } from '../services/gpsTrackerService';
import { HistoricoPosicao, RelatorioSessao, Veiculo } from '../types';

export interface MetricasCombustivelCusto {
  distanciaKm: number;
  litrosConsumidos: number;
  custoTotal: number;
  consumoMedioKml: number;
  precoLitro: number;
  tipoApuracao: 'AUDITADO VIA ECU / OBD2' | 'AUDITADO VIA ECU / OBD2 (CONSOLIDADO)' | 'ESTIMATIVA TEÓRICA (GPS)';
}

export interface TelemetriaEcuConsolidada {
  disponivel: boolean;
  origemCelular: boolean;
  tempMax: number | null;
  rpmMax: number | null;
  rpmMedio: number | null;
  tensaoMin: number | null;
  tensaoMedia: number | null;
  nivelCombustivel: number | null;
  mafMedio: number | null;
  superaquecimento: boolean;
}

export interface ResumoConsolidadoCorrida {
  distanciaKm: number;
  velocidadeMaximaKmH: number;
  duracaoTotalMin: number;
  duracaoTurnoTexto: string;
  tempoTransitoMin: number;
  tempoParadoMin: number;
  tempoSemSinalMin: number;
  litrosConsumidos: number;
  custoTotal: number;
  consumoMedioKml: number;
  precoLitro: number;
  tipoApuracao: 'AUDITADO VIA ECU / OBD2' | 'AUDITADO VIA ECU / OBD2 (CONSOLIDADO)' | 'ESTIMATIVA TEÓRICA (GPS)';
  ecu: TelemetriaEcuConsolidada;
}

const TEMP_CRITICA_ECU_C = 105;

function parseTimestampSegura(raw?: any): number {
  if (!raw) return NaN;
  const s = String(raw).trim();
  try {
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s)) {
      return new Date(s.replace(' ', 'T') + 'Z').getTime();
    }
    const val = new Date(s).getTime();
    return isNaN(val) ? NaN : val;
  } catch {
    return NaN;
  }
}

function parseDadosExtras(raw: any): Record<string, any> | null {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

function extrairDistanciaSessoesKm(sessoes: RelatorioSessao[]): number {
  if (!Array.isArray(sessoes) || sessoes.length === 0) return 0;
  const total = sessoes.reduce((acc, s) => {
    const distFinalM = Number((s as any)?.distancia_final_m || 0);
    if (distFinalM > 0) return acc + distFinalM / 1000;
    const distObdM = Number((s as any)?.distancia_obd_m || 0);
    if (distObdM > 0) return acc + distObdM / 1000;
    const kmDireto = Number(s?.distancia_km || (s as any)?.distanciaKm || (s as any)?.distancia_total_km || 0);
    if (kmDireto > 0) return acc + kmDireto;
    const distGpsM = Number((s as any)?.distancia_gps_m || 0);
    if (distGpsM > 0) return acc + distGpsM / 1000;
    const kmIni = Number((s as any)?.km_inicial || 0);
    const kmFim = Number((s as any)?.km_final || 0);
    if (kmFim > kmIni && kmIni > 0) return acc + (kmFim - kmIni);
    return acc;
  }, 0);
  return Number(total.toFixed(2));
}

function extrairTimestampPontoMs(p: HistoricoPosicao): number {
  return parseTimestampSegura(
    p?.capturado_em || p?.data_hora_gps || p?.data_hora || (p as any)?.criado_em || (p as any)?.data_hora_servidor
  );
}

function pesoCompletudeHistorico(p: HistoricoPosicao): number {
  let peso = 0;
  if (p?.sessao_id) peso += 12;
  const odo = Number(p?.odometro || (p as any)?.odometro_km || 0);
  if (odo > 0) peso += 10;
  const distM = Number((p as any)?.distancia_percorrida_m || 0);
  if (distM > 0) peso += 5;
  if ((Number(p?.rpm) || 0) > 0) peso += 2;
  if ((Number(p?.temperatura_motor) || 0) > 0) peso += 2;
  if ((Number(p?.tensao_bateria) || 0) > 0) peso += 2;
  if ((Number(p?.velocidade) || 0) > 0) peso += 1;
  return peso;
}

/**
 * Ordena cronologicamente por capturado_em / criado_em, deduplica colisões no mesmo segundo UTC
 * por veículo (preservando o ponto mais completo) e blinda a monotonicidade do odômetro
 * impedindo regressões espúrias entre pontos ou sessões.
 */
export function normalizarPontosEOrdenarOdometro(pontos: HistoricoPosicao[]): HistoricoPosicao[] {
  if (!Array.isArray(pontos) || pontos.length === 0) return [];

  const ordenados = [...pontos].sort((a, b) => {
    const tA = extrairTimestampPontoMs(a);
    const tB = extrairTimestampPontoMs(b);
    if (!isNaN(tA) && !isNaN(tB) && tA !== tB) return tA - tB;
    const cA = parseTimestampSegura((a as any)?.criado_em || (a as any)?.data_hora_servidor);
    const cB = parseTimestampSegura((b as any)?.criado_em || (b as any)?.data_hora_servidor);
    if (!isNaN(cA) && !isNaN(cB) && cA !== cB) return cA - cB;
    return String(a?.id || '').localeCompare(String(b?.id || ''));
  });

  // 1. Deduplicação por (veiculo_id + segundo UTC), preservando o registro mais completo
  const porChave = new Map<string, number>();
  const deduplicados: HistoricoPosicao[] = [];

  for (const p of ordenados) {
    if (!p) continue;
    const ts = extrairTimestampPontoMs(p);
    const veicKey = String(p.veiculo_id || 'veic');
    if (!isNaN(ts)) {
      const segUtc = Math.floor(ts / 1000);
      const chave = `${veicKey}_${segUtc}`;
      const idxExist = porChave.get(chave);
      if (idxExist !== undefined) {
        const atual = deduplicados[idxExist];
        if (pesoCompletudeHistorico(p) > pesoCompletudeHistorico(atual)) {
          deduplicados[idxExist] = {
            ...atual,
            ...p,
            sessao_id: p.sessao_id || atual.sessao_id,
            odometro: Math.max(Number(p.odometro || (p as any).odometro_km || 0), Number(atual.odometro || (atual as any).odometro_km || 0))
          };
        } else if (!atual.sessao_id && p.sessao_id) {
          deduplicados[idxExist] = { ...atual, sessao_id: p.sessao_id };
        }
        continue;
      }
      porChave.set(chave, deduplicados.length);
    }
    deduplicados.push(p);
  }

  // 2. Blindagem estrita de odômetro monotônico crescente por veículo
  const ultimoEstadoPorVeic = new Map<string, { odo: number; lat: number; lng: number; sessaoId: string }>();

  return deduplicados.map((p) => {
    const veicKey = String(p.veiculo_id || 'veic');
    const sessKey = String(p.sessao_id || '');
    const lat = Number(p.latitude);
    const lng = Number(p.longitude);
    const coordValida = !isNaN(lat) && !isNaN(lng) && (lat !== 0 || lng !== 0);
    const odoBruto = Number(p.odometro || (p as any).odometro_km || 0);
    let distM = Number((p as any).distancia_percorrida_m || 0);
    const prev = ultimoEstadoPorVeic.get(veicKey);

    let odoSeguro = isFinite(odoBruto) && odoBruto > 0 ? Number(odoBruto.toFixed(2)) : 0;

    if (prev) {
      let deltaDist = 0;
      if (coordValida && prev.lat !== 0 && prev.lng !== 0 && (!sessKey || !prev.sessaoId || sessKey === prev.sessaoId)) {
        const d = calcularDistanciaMetros(prev.lat, prev.lng, lat, lng);
        if (d >= 2.0 && d <= 1500.0) {
          deltaDist = d;
        }
      }
      if (distM <= 0 && deltaDist >= 2.0) {
        distM = Number(deltaDist.toFixed(2));
      }

      // Impede qualquer regressão artificial de odômetro (queda abaixo do último odômetro válido)
      if (prev.odo > 0) {
        const esperadoMin = Number((prev.odo + (distM > 0 ? distM / 1000 : 0)).toFixed(2));
        if (odoSeguro <= 0 || odoSeguro < prev.odo) {
          odoSeguro = esperadoMin;
        }
      }
    }

    if (coordValida || odoSeguro > 0) {
      ultimoEstadoPorVeic.set(veicKey, {
        odo: Math.max(prev?.odo || 0, odoSeguro),
        lat: coordValida ? lat : (prev?.lat || 0),
        lng: coordValida ? lng : (prev?.lng || 0),
        sessaoId: sessKey || prev?.sessaoId || ''
      });
    }

    return {
      ...p,
      odometro: odoSeguro,
      ...(distM > 0 ? { distancia_percorrida_m: distM } : {})
    } as HistoricoPosicao;
  });
}

/**
 * Isola rigorosamente os pontos pertencentes a UMA única corrida/sessão,
 * garantindo que pontos de outra sessão/turno NUNCA se misturem ao relatório individual.
 */
export function filtrarPontosDaCorrida(
  pontos: HistoricoPosicao[],
  sessao: Partial<RelatorioSessao> | null | undefined,
  sessaoIdExplicito?: string | number | null
): HistoricoPosicao[] {
  if (!Array.isArray(pontos) || pontos.length === 0) return [];
  const sIdRaw = sessao?.id ?? sessaoIdExplicito;
  const sId = sIdRaw !== null && sIdRaw !== undefined ? String(sIdRaw).trim() : '';
  if (!sId || sId === 'todas') {
    return normalizarPontosEOrdenarOdometro(pontos);
  }

  const ehTrechoSintetico = sId.startsWith('trecho_') || sId.startsWith('dia-');

  // 1. Correspondência estrita por sessao_id quando for sessão real do banco
  if (!ehTrechoSintetico) {
    const porSessaoId = pontos.filter(
      (p) => p && p.sessao_id !== null && p.sessao_id !== undefined && String(p.sessao_id).trim() === sId
    );
    if (porSessaoId.length > 0) {
      return normalizarPontosEOrdenarOdometro(porSessaoId);
    }
  }

  // 2. Fallback por janela temporal exata (iniciado_em .. finalizado_em),
  //    EXCLUINDO explicitamente qualquer ponto que pertença a outro sessao_id!
  const tIni = parseTimestampSegura(sessao?.iniciado_em);
  const tFim = parseTimestampSegura(sessao?.finalizado_em || (sessao as any)?.encerrado_em);
  if (!isNaN(tIni)) {
    const margemMs = ehTrechoSintetico ? 1000 : 5000;
    const filtradosJanela = pontos.filter((p) => {
      if (!p) return false;
      const pSid = p.sessao_id !== null && p.sessao_id !== undefined ? String(p.sessao_id).trim() : '';
      if (pSid && pSid !== 'sem_sessao' && pSid !== sId) {
        return false; // Nunca mistura pontos explicitamente vinculados a outra corrida
      }
      const tp = extrairTimestampPontoMs(p);
      if (isNaN(tp)) return false;
      if (!isNaN(tFim) && tFim >= tIni) {
        return tp >= tIni - margemMs && tp <= tFim + margemMs;
      }
      return tp >= tIni - margemMs;
    });
    return normalizarPontosEOrdenarOdometro(filtradosJanela);
  }

  return [];
}

/**
 * Calcula a distância canônica (km) de um conjunto de pontos,
 * garantindo ordenação cronológica por capturado_em/criado_em, deduplicação por segundo UTC,
 * filtro anti-zigue-zague, anti-teletransporte (> 180 km/h), quebra por sessão
 * e reconciliação por variação monotônica de odômetro por sessão.
 */
export function calcularDistanciaCanonicaKm(
  pontosEntrada: HistoricoPosicao[],
  sessoes: RelatorioSessao[] = []
): { distanciaKm: number; velocidadeMaximaDireta: number } {
  const pontosOrdenados = normalizarPontosEOrdenarOdometro(Array.isArray(pontosEntrada) ? pontosEntrada : []);
  let distMetros = 0;
  let vMax = 0;

  // Agrupa leituras válidas (já monotônicas) de odômetro por sessão para evitar distorção entre corridas distintas
  const odometrosPorSessao = new Map<string, { primeiro: number; ultimo: number; count: number }>();

  for (let i = 0; i < pontosOrdenados.length; i++) {
    const p = pontosOrdenados[i];
    if (!p) continue;
    const odo = Number(p.odometro || (p as any).odometro_km || 0);
    if (!isNaN(odo) && odo > 0) {
      const sKey = p.sessao_id ? String(p.sessao_id) : '__unica__';
      const cur = odometrosPorSessao.get(sKey);
      if (!cur) {
        odometrosPorSessao.set(sKey, { primeiro: odo, ultimo: odo, count: 1 });
      } else {
        if (odo > cur.ultimo) cur.ultimo = odo;
        cur.count += 1;
      }
    }
    const vel = Number(p.velocidade) || 0;
    if (vel > vMax && vel <= 190) vMax = vel;
  }

  for (let i = 0; i < pontosOrdenados.length - 1; i++) {
    const p1 = pontosOrdenados[i];
    const p2 = pontosOrdenados[i + 1];
    if (!p1 || !p2) continue;

    // Nunca soma distância entre sessões distintas
    if (p1.sessao_id && p2.sessao_id && String(p1.sessao_id) !== String(p2.sessao_id)) {
      continue;
    }

    const lat1 = Number(p1.latitude);
    const lng1 = Number(p1.longitude);
    const lat2 = Number(p2.latitude);
    const lng2 = Number(p2.longitude);
    if (
      isNaN(lat1) || isNaN(lng1) || isNaN(lat2) || isNaN(lng2) ||
      (lat1 === 0 && lng1 === 0) || (lat2 === 0 && lng2 === 0)
    ) {
      continue;
    }

    const d = calcularDistanciaMetros(lat1, lng1, lat2, lng2);
    const t1 = parseTimestampSegura(p1.capturado_em || p1.data_hora_gps || p1.data_hora || (p1 as any).data_hora_servidor);
    const t2 = parseTimestampSegura(p2.capturado_em || p2.data_hora_gps || p2.data_hora || (p2 as any).data_hora_servidor);

    // Ignora ruído estático (< 3m) com veículo parado
    if (d < 3.0 && (Number(p1.velocidade) || 0) < 2.0 && (Number(p2.velocidade) || 0) < 2.0) {
      continue;
    }

    if (!isNaN(t1) && !isNaN(t2) && t2 > t1) {
      const dtSec = (t2 - t1) / 1000;
      // Descarta saltos fisicamente impossíveis (> 180 km/h = 50 m/s) ou lacunas longas (> 180s com salto > 1500m)
      if ((dtSec > 0 && dtSec <= 180 && d / dtSec > 50) || (dtSec > 180 && d > 1500)) {
        continue;
      }
      const velTrechoEst = RouteMatchingService.estimarVelocidadeTrechoKmh(
        Math.max(Number(p1.velocidade) || 0, Number(p2.velocidade) || 0),
        d,
        dtSec
      );
      if (velTrechoEst > vMax && velTrechoEst <= 190) {
        vMax = velTrechoEst;
      }
    } else if (d > 800) {
      continue;
    }

    distMetros += d;
  }

  let distKm = Number((distMetros / 1000).toFixed(2));

  // Reconciliação com odômetro monotônico gravado pelo serviço nativo/ECU (evita divergência por pacotes descartados)
  let variacaoOdoTotalKm = 0;
  odometrosPorSessao.forEach((info) => {
    if (info.count >= 2 && info.ultimo > info.primeiro) {
      variacaoOdoTotalKm += info.ultimo - info.primeiro;
    }
  });
  variacaoOdoTotalKm = Number(variacaoOdoTotalKm.toFixed(2));

  if (variacaoOdoTotalKm > 0.05) {
    if (distKm <= 0 || distKm > variacaoOdoTotalKm * 1.35 || distKm < variacaoOdoTotalKm * 0.65) {
      distKm = variacaoOdoTotalKm;
    }
  }

  if (distKm <= 0) {
    distKm = extrairDistanciaSessoesKm(sessoes);
  }

  return {
    distanciaKm: Number(distKm.toFixed(2)),
    velocidadeMaximaDireta: Math.round(vMax)
  };
}

/**
 * Padroniza os cálculos de combustível e custo operacional entre a tela de Histórico e o Dossiê PDF.
 * Recebe opcionalmente `distanciaKmCanonica` para garantir 100% de fidelidade contábil entre tela e PDF.
 */
export function calcularCombustivelECustoUnificado(
  pontos: HistoricoPosicao[],
  veiculo: Partial<Veiculo> | null | undefined,
  sessoes: RelatorioSessao[] = [],
  sessaoSelecionadaId: string | number = 'todas',
  distanciaKmCanonica?: number
): MetricasCombustivelCusto {
  const { consumoKml: mediaPadrao, precoLitro } = RouteMatchingService.obterParametrosCombustivel(veiculo as any);
  const mediaBase = mediaPadrao > 0 ? mediaPadrao : 11.5;

  const pontosOrdenados = RouteMatchingService.ordenarPontosCronologicamente(Array.isArray(pontos) ? pontos : []);
  const distKm =
    typeof distanciaKmCanonica === 'number' && !isNaN(distanciaKmCanonica) && distanciaKmCanonica >= 0
      ? Number(distanciaKmCanonica.toFixed(2))
      : calcularDistanciaCanonicaKm(pontosOrdenados, sessoes).distanciaKm;

  let litrosConsumidos = 0;
  let mediaFinal = mediaBase;
  let tipoApuracao: 'AUDITADO VIA ECU / OBD2' | 'AUDITADO VIA ECU / OBD2 (CONSOLIDADO)' | 'ESTIMATIVA TEÓRICA (GPS)' = 'ESTIMATIVA TEÓRICA (GPS)';

  const temTelemetriaEcuDireta =
    pontosOrdenados.some((p) => {
      const ex = parseDadosExtras(p.dados_extras_json);
      return (
        (Number(p.rpm) || 0) > 0 ||
        (Number(p.temperatura_motor) || 0) > 0 ||
        (Number(p.tensao_bateria) || 0) > 0 ||
        (Number(ex?.rpm) || 0) > 0 ||
        (Number(ex?.temperatura_motor) || 0) > 0 ||
        (Number(ex?.tensao_bateria) || 0) > 0 ||
        (Number(ex?.maf) || 0) > 0 ||
        ex?.origem_consumo === 'obd2_ecu'
      );
    }) ||
    (Array.isArray(sessoes) &&
      sessoes.some(
        (s) =>
          (Number(s?.rpm_maximo) || 0) > 0 ||
          (Number(s?.temp_motor_max) || 0) > 0 ||
          (Number(s?.tensao_bateria_min) || 0) > 0
      ));

  const consumoPlausivel = (km: number, litros: number): boolean => {
    if (litros <= 0) return false;
    if (km <= 0.05) return litros <= 2.0;
    const kml = km / litros;
    return kml >= 2.0 && kml <= 35.0;
  };

  if (sessaoSelecionadaId === 'todas' && Array.isArray(sessoes) && sessoes.length > 1) {
    let somaLitros = 0;
    let usouEcuReal = false;

    for (const s of sessoes) {
      const sId = String(s.id);
      const ptsSessao = pontosOrdenados.filter((p) => p.sessao_id && String(p.sessao_id) === sId);
      const dKmSessao = calcularDistanciaCanonicaKm(ptsSessao, [s]).distanciaKm;

      let ultimoExtrasSessao: Record<string, any> | null = null;
      for (let j = ptsSessao.length - 1; j >= 0; j--) {
        const ex = parseDadosExtras(ptsSessao[j].dados_extras_json);
        if (ex && (Number(ex.litros_consumidos_sessao) > 0 || ex.origem_consumo === 'obd2_ecu' || Number(ex.rpm) > 0)) {
          ultimoExtrasSessao = ex;
          break;
        }
      }

      const litrosExtras = Number(ultimoExtrasSessao?.litros_consumidos_sessao || 0);
      const litrosSessao = Number(
        (s as any).consumo_combustivel_estimado ??
          (s as any).combustivel_estimado_l ??
          (s as any).litrosConsumidos ??
          (s as any).consumoLitros ??
          (s as any).litros_consumidos ??
          0
      );

      if (consumoPlausivel(dKmSessao, litrosExtras)) {
        somaLitros += litrosExtras;
        usouEcuReal = true;
      } else if (consumoPlausivel(dKmSessao, litrosSessao)) {
        somaLitros += litrosSessao;
        usouEcuReal = true;
      } else if (dKmSessao > 0 && mediaBase > 0) {
        somaLitros += dKmSessao / mediaBase;
      }
    }

    if (somaLitros > 0) {
      litrosConsumidos = somaLitros;
      mediaFinal =
        usouEcuReal && distKm > 0 && consumoPlausivel(distKm, somaLitros)
          ? Number((distKm / somaLitros).toFixed(1))
          : mediaBase;
      if (usouEcuReal || temTelemetriaEcuDireta) {
        tipoApuracao = 'AUDITADO VIA ECU / OBD2 (CONSOLIDADO)';
      }
    } else {
      litrosConsumidos = distKm > 0 && mediaBase > 0 ? distKm / mediaBase : 0;
      mediaFinal = mediaBase;
      if (temTelemetriaEcuDireta) {
        tipoApuracao = 'AUDITADO VIA ECU / OBD2 (CONSOLIDADO)';
      }
    }
  } else {
    let ultimoExtrasValido: Record<string, any> | null = null;
    for (let j = pontosOrdenados.length - 1; j >= 0; j--) {
      const ex = parseDadosExtras(pontosOrdenados[j].dados_extras_json);
      if (ex && (Number(ex.litros_consumidos_sessao) > 0 || ex.origem_consumo === 'obd2_ecu' || Number(ex.rpm) > 0)) {
        ultimoExtrasValido = ex;
        break;
      }
    }

    const sessaoAlvo =
      Array.isArray(sessoes) && sessoes.length > 0
        ? sessoes.find((s) => String(s.id) === String(sessaoSelecionadaId)) || sessoes[0]
        : null;

    const litrosExtras = Number(ultimoExtrasValido?.litros_consumidos_sessao || 0);
    const litrosNaSessao = Number(
      (sessaoAlvo as any)?.consumo_combustivel_estimado ??
        (sessaoAlvo as any)?.litrosConsumidos ??
        (sessaoAlvo as any)?.consumoLitros ??
        (sessaoAlvo as any)?.litros_consumidos ??
        (sessaoAlvo as any)?.combustivel_estimado_l ??
        0
    );

    if (consumoPlausivel(distKm, litrosExtras)) {
      litrosConsumidos = litrosExtras;
      const mediaExtras = Number(ultimoExtrasValido?.media_real_sessao_kml || 0);
      mediaFinal =
        mediaExtras >= 2.0 && mediaExtras <= 35.0
          ? Number(mediaExtras.toFixed(1))
          : distKm > 0
          ? Number((distKm / litrosExtras).toFixed(1))
          : mediaBase;
      tipoApuracao = 'AUDITADO VIA ECU / OBD2';
    } else if (consumoPlausivel(distKm, litrosNaSessao)) {
      litrosConsumidos = litrosNaSessao;
      mediaFinal = distKm > 0 ? Number((distKm / litrosNaSessao).toFixed(1)) : mediaBase;
      tipoApuracao = 'AUDITADO VIA ECU / OBD2';
    } else {
      litrosConsumidos = distKm > 0 && mediaBase > 0 ? distKm / mediaBase : 0;
      mediaFinal = mediaBase;
      if (temTelemetriaEcuDireta) {
        tipoApuracao = sessaoSelecionadaId === 'todas' ? 'AUDITADO VIA ECU / OBD2 (CONSOLIDADO)' : 'AUDITADO VIA ECU / OBD2';
      }
    }
  }

  litrosConsumidos = Number(Number(litrosConsumidos).toFixed(2));
  mediaFinal = Number(Number(mediaFinal > 0 ? mediaFinal : mediaBase).toFixed(1));
  const custoTotal = Number((litrosConsumidos * precoLitro).toFixed(2));

  return {
    distanciaKm: distKm,
    litrosConsumidos,
    custoTotal,
    consumoMedioKml: mediaFinal,
    precoLitro,
    tipoApuracao
  };
}

/**
 * FONTE ÚNICA CANÔNICA DE MÉTRICAS DA CORRIDA / PERÍODO:
 * Consumida igualmente pela tela Histórico de Trajetos, Folha Individual do PDF e Fechamento Consolidado do PDF.
 */
export function calcularResumoConsolidadoCorrida(params: {
  pontos: HistoricoPosicao[];
  veiculo?: Partial<Veiculo> | null;
  sessoes?: RelatorioSessao[];
  sessaoSelecionadaId?: string | number;
  tempoParadoParadasMin?: number;
}): ResumoConsolidadoCorrida {
  const {
    pontos,
    veiculo,
    sessoes = [],
    sessaoSelecionadaId = 'todas',
    tempoParadoParadasMin = 0
  } = params;

  const { consumoKml: mediaPadrao, precoLitro } = RouteMatchingService.obterParametrosCombustivel(veiculo as any);

  // Isolamento estrito de corrida única: quando sessaoSelecionadaId !== 'todas', filtra exclusivamente os pontos e sessão daquela corrida
  const sessaoSelecionadaStr = sessaoSelecionadaId !== undefined && sessaoSelecionadaId !== null ? String(sessaoSelecionadaId).trim() : 'todas';
  const ehCorridaUnica = sessaoSelecionadaStr !== '' && sessaoSelecionadaStr !== 'todas';
  const sessoesEscopo = ehCorridaUnica
    ? (Array.isArray(sessoes) ? sessoes.filter((s) => String(s.id) === sessaoSelecionadaStr) : [])
    : (Array.isArray(sessoes) ? sessoes : []);
  const sessaoAlvoUnica = ehCorridaUnica ? (sessoesEscopo[0] || null) : null;

  const pontosIsolados = ehCorridaUnica
    ? filtrarPontosDaCorrida(Array.isArray(pontos) ? pontos : [], sessaoAlvoUnica, sessaoSelecionadaStr)
    : normalizarPontosEOrdenarOdometro(Array.isArray(pontos) ? pontos : []);
  const pontosOrdenados = RouteMatchingService.ordenarPontosCronologicamente(pontosIsolados);

  if (pontosOrdenados.length === 0 && sessoesEscopo.length === 0) {
    return {
      distanciaKm: 0,
      velocidadeMaximaKmH: 0,
      duracaoTotalMin: 0,
      duracaoTurnoTexto: '0 min',
      tempoTransitoMin: 0,
      tempoParadoMin: 0,
      tempoSemSinalMin: 0,
      litrosConsumidos: 0,
      custoTotal: 0,
      consumoMedioKml: mediaPadrao > 0 ? mediaPadrao : 11.5,
      precoLitro,
      tipoApuracao: 'ESTIMATIVA TEÓRICA (GPS)',
      ecu: {
        disponivel: false,
        origemCelular: veiculo?.fonte_dado === 'celular',
        tempMax: null,
        rpmMax: null,
        rpmMedio: null,
        tensaoMin: null,
        tensaoMedia: null,
        nivelCombustivel: null,
        mafMedio: null,
        superaquecimento: false
      }
    };
  }

  // 1. Distância canônica única
  const { distanciaKm, velocidadeMaximaDireta } = calcularDistanciaCanonicaKm(pontosOrdenados, sessoesEscopo);

  // 2. Tempos canônicos únicos (duração real entre 1º e último ponto, parado e trânsito)
  // Detecta se houve deslocamento real entre pontos para NUNCA marcar "1 min de trânsito" quando parado ou com 1 ponto
  let deslocamentoDiretoM = 0;
  if (pontosOrdenados.length > 1) {
    for (let i = 1; i < pontosOrdenados.length; i++) {
      const a = pontosOrdenados[i - 1];
      const b = pontosOrdenados[i];
      const lat1 = Number(a.latitude);
      const lng1 = Number(a.longitude);
      const lat2 = Number(b.latitude);
      const lng2 = Number(b.longitude);
      if (!isNaN(lat1) && !isNaN(lng1) && !isNaN(lat2) && !isNaN(lng2) && (lat1 !== 0 || lng1 !== 0) && (lat2 !== 0 || lng2 !== 0)) {
        const segM = calcularDistanciaMetros(lat1, lng1, lat2, lng2);
        if (segM >= 3 && segM <= 1500) {
          deslocamentoDiretoM += segM;
        }
      }
    }
  }
  const velocidadeMovimentoDetectada = pontosOrdenados.some((p) => {
    const v = Number(p.velocidade) || 0;
    return v >= 2 && v <= 190;
  });
  const houveDeslocamento =
    distanciaKm > 0 ||
    deslocamentoDiretoM >= 15 ||
    (pontosOrdenados.length > 1 && velocidadeMovimentoDetectada);

  let duracaoRealMs = 0;
  let duracaoTotalMin = 0;
  if (pontosOrdenados.length > 1) {
    const tPrim = parseTimestampSegura(
      pontosOrdenados[0].capturado_em || pontosOrdenados[0].data_hora_gps || pontosOrdenados[0].data_hora || (pontosOrdenados[0] as any).data_hora_servidor
    );
    const ult = pontosOrdenados[pontosOrdenados.length - 1];
    const tUlt = parseTimestampSegura(
      ult.capturado_em || ult.data_hora_gps || ult.data_hora || (ult as any).data_hora_servidor
    );
    if (!isNaN(tPrim) && !isNaN(tUlt) && tUlt > tPrim) {
      duracaoRealMs = tUlt - tPrim;
      const diffMin = duracaoRealMs / 60000;
      if (diffMin >= 0.5) {
        duracaoTotalMin = Math.round(diffMin);
      } else if (houveDeslocamento) {
        duracaoTotalMin = 1;
      } else {
        duracaoTotalMin = 0;
      }
    }
  }
  if (duracaoTotalMin <= 0 && duracaoRealMs <= 0 && sessoesEscopo.length > 0) {
    const sessMinTotal = sessoesEscopo.reduce((acc, s) => {
      const ti = parseTimestampSegura(s.iniciado_em);
      const tf = parseTimestampSegura(s.finalizado_em || (s as any).encerrado_em);
      if (!isNaN(ti) && !isNaN(tf) && tf > ti) return acc + (tf - ti) / 60000;
      const dm = Number(s.duracao_minutos || 0);
      if (dm > 0 && houveDeslocamento) return acc + dm;
      return acc;
    }, 0);
    if (sessMinTotal >= 0.5) {
      duracaoTotalMin = Math.round(sessMinTotal);
    } else if (sessMinTotal > 0 && houveDeslocamento) {
      duracaoTotalMin = 1;
    }
  }

  const tempoParadoBruto =
    pontosOrdenados.length >= 2
      ? Math.max(0, Math.round(tempoParadoParadasMin))
      : Math.max(0, Math.round(sessoesEscopo.reduce((acc, s) => acc + (Number(s.tempo_parado_minutos) || 0), 0)));

  let tempoParadoMin = 0;
  let tempoTransitoMin = 0;
  if (!houveDeslocamento) {
    // Sem deslocamento real entre pontos: trânsito é rigorosamente 0 min (jamais marca 1 min fictício)
    tempoTransitoMin = 0;
    tempoParadoMin = Math.max(tempoParadoBruto, duracaoTotalMin);
  } else {
    tempoParadoMin = Math.min(duracaoTotalMin, tempoParadoBruto);
    tempoTransitoMin = Math.max(0, duracaoTotalMin - tempoParadoMin);
    if (tempoTransitoMin === 0 && distanciaKm > 0 && tempoParadoMin === 0) {
      tempoTransitoMin = 1;
      duracaoTotalMin = Math.max(1, duracaoTotalMin);
    }
  }

  const horasDur = Math.floor(duracaoTotalMin / 60);
  const minsDur = duracaoTotalMin % 60;
  const duracaoTurnoTexto =
    duracaoTotalMin === 0 && duracaoRealMs > 0
      ? `${Math.max(1, Math.round(duracaoRealMs / 1000))} seg`
      : horasDur > 0
      ? `${horasDur}h ${minsDur}min`
      : `${duracaoTotalMin} min`;

  // 3. Velocidade máxima canônica única
  const vMaxFiltrada = pontosOrdenados.length > 0 ? RouteMatchingService.calcularVelocidadeMaximaFiltrada(pontosOrdenados) : 0;
  const vMaxSessoes = sessoesEscopo.reduce((m, s) => Math.max(m, Number(s.velocidade_maxima) || 0), 0);
  let velocidadeMaximaKmH = Math.round(Math.max(vMaxFiltrada, velocidadeMaximaDireta, vMaxSessoes));
  if (velocidadeMaximaKmH <= 0 && distanciaKm > 0 && tempoTransitoMin > 0) {
    velocidadeMaximaKmH = Math.min(160, Math.max(1, Math.round(distanciaKm / (tempoTransitoMin / 60))));
  }

  // 4. Combustível, média e custo calculados estritamente sobre a distância canônica
  const combustivel = calcularCombustivelECustoUnificado(
    pontosOrdenados,
    veiculo,
    sessoesEscopo,
    sessaoSelecionadaId,
    distanciaKm
  );

  // 5. Telemetria ECU / OBD2 consolidada (colunas diretas + dados_extras_json + sessões do escopo)
  const temps: number[] = [];
  const rpms: number[] = [];
  const tensoes: number[] = [];
  const combustiveis: number[] = [];
  const mafs: number[] = [];

  for (const p of pontosOrdenados) {
    const ex = parseDadosExtras(p.dados_extras_json);
    const tVal = Number(p.temperatura_motor ?? ex?.temperatura_motor ?? 0);
    if (isFinite(tVal) && tVal > 0 && tVal < 180) temps.push(tVal);

    const rVal = Number(p.rpm ?? ex?.rpm ?? 0);
    if (isFinite(rVal) && rVal > 0 && rVal < 12000) rpms.push(rVal);

    const vVal = Number(p.tensao_bateria ?? ex?.tensao_bateria ?? 0);
    if (isFinite(vVal) && vVal > 5 && vVal < 36) tensoes.push(vVal);

    const cVal = Number((p as any).nivel_combustivel ?? ex?.nivel_combustivel ?? 0);
    if (isFinite(cVal) && cVal > 0 && cVal <= 100) combustiveis.push(cVal);

    const mVal = Number((p as any).maf ?? ex?.maf ?? ex?.maf_gs ?? 0);
    if (isFinite(mVal) && mVal > 0 && mVal < 400) mafs.push(mVal);
  }

  const sessTempMax = sessoesEscopo.reduce<number | null>((acc, s) => {
    const df = (s as any)?.dados_fechamento;
    const val = Number(s?.temp_motor_max ?? df?.temp_motor_max);
    if (isFinite(val) && val > 0) return acc === null ? val : Math.max(acc, val);
    return acc;
  }, null);
  const sessRpmMax = sessoesEscopo.reduce<number | null>((acc, s) => {
    const df = (s as any)?.dados_fechamento;
    const val = Number(s?.rpm_maximo ?? df?.rpm_maximo);
    if (isFinite(val) && val > 0) return acc === null ? val : Math.max(acc, val);
    return acc;
  }, null);
  const sessTensaoMin = sessoesEscopo.reduce<number | null>((acc, s) => {
    const df = (s as any)?.dados_fechamento;
    const val = Number(s?.tensao_bateria_min ?? df?.tensao_bateria_min);
    if (isFinite(val) && val > 5) return acc === null ? val : Math.min(acc, val);
    return acc;
  }, null);

  const tempMax = temps.length > 0 ? Math.round(Math.max(...temps)) : sessTempMax;
  const rpmMax = rpms.length > 0 ? Math.round(Math.max(...rpms)) : sessRpmMax;
  const rpmMedio = rpms.length > 0 ? Math.round(rpms.reduce((a, b) => a + b, 0) / rpms.length) : null;
  const tensaoMin = tensoes.length > 0 ? Number(Math.min(...tensoes).toFixed(1)) : sessTensaoMin;
  const tensaoMedia = tensoes.length > 0 ? Number((tensoes.reduce((a, b) => a + b, 0) / tensoes.length).toFixed(1)) : null;
  const nivelCombustivel = combustiveis.length > 0 ? Math.round(combustiveis[combustiveis.length - 1]) : null;
  const mafMedio = mafs.length > 0 ? Number((mafs.reduce((a, b) => a + b, 0) / mafs.length).toFixed(1)) : null;
  const superaquecimento =
    (tempMax !== null && tempMax >= TEMP_CRITICA_ECU_C) ||
    sessoesEscopo.some((s) => Number(s?.alerta_superaquecimento) === 1);
  const ecuDisponivel =
    tempMax !== null || rpmMax !== null || tensaoMin !== null || nivelCombustivel !== null || mafMedio !== null;

  return {
    distanciaKm,
    velocidadeMaximaKmH,
    duracaoTotalMin,
    duracaoTurnoTexto,
    tempoTransitoMin,
    tempoParadoMin,
    tempoSemSinalMin: 0,
    litrosConsumidos: combustivel.litrosConsumidos,
    custoTotal: combustivel.custoTotal,
    consumoMedioKml: combustivel.consumoMedioKml,
    precoLitro: combustivel.precoLitro,
    tipoApuracao: combustivel.tipoApuracao,
    ecu: {
      disponivel: ecuDisponivel,
      origemCelular: !ecuDisponivel && (sessoesEscopo[0]?.veiculo_fonte || veiculo?.fonte_dado) === 'celular',
      tempMax,
      rpmMax,
      rpmMedio,
      tensaoMin,
      tensaoMedia,
      nivelCombustivel,
      mafMedio,
      superaquecimento
    }
  };
}

export interface ItemTotalizacaoCorrida {
  distanciaKm?: number;
  transitoMin?: number;
  paradoMin?: number;
  litrosFinais?: number;
  litrosConsumidos?: number;
  custoTotalCorrida?: number;
  custoTotalEstimado?: number;
  mediaKmLFinal?: number;
  consumoMedioKml?: number;
  vMax?: number;
}

export interface TotaisGeraisCorridas {
  totalCorridas: number;
  totalKm: number;
  totalTransitoMin: number;
  totalParadoMin: number;
  totalTempoMin: number;
  totalLitros: number;
  totalCusto: number;
  vMaxGeral: number;
  mediaGlobalKml: number;
}

/**
 * Consolida o TOTAL GERAL DE TODAS AS CORRIDAS do período/filtro selecionado
 * usando exatamente os valores já auditados de cada corrida individual.
 */
export function calcularTotaisGeraisCorridas(itens: ItemTotalizacaoCorrida[]): TotaisGeraisCorridas {
  const lista = Array.isArray(itens) ? itens : [];
  let totalKm = 0;
  let totalLitros = 0;
  let totalCusto = 0;
  let totalTransitoMin = 0;
  let totalParadoMin = 0;
  let vMaxGeral = 0;

  for (const item of lista) {
    if (!item) continue;
    totalKm += Number(item.distanciaKm || 0);
    totalLitros += Number(item.litrosFinais ?? item.litrosConsumidos ?? 0);
    totalCusto += Number(item.custoTotalCorrida ?? item.custoTotalEstimado ?? 0);
    totalTransitoMin += Number(item.transitoMin || 0);
    totalParadoMin += Number(item.paradoMin || 0);
    const v = Number(item.vMax || 0);
    if (v > vMaxGeral) vMaxGeral = v;
  }

  totalKm = Number(totalKm.toFixed(2));
  totalLitros = Number(totalLitros.toFixed(2));
  totalCusto = Number(totalCusto.toFixed(2));
  const totalTempoMin = Math.round(totalTransitoMin + totalParadoMin);

  let mediaGlobalKml = 0;
  if (lista.length === 1) {
    mediaGlobalKml = Number(Number(lista[0].mediaKmLFinal ?? lista[0].consumoMedioKml ?? 0).toFixed(1));
  } else {
    const litrosPonderados = lista.reduce((acc, item) => {
      const km = Number(item?.distanciaKm || 0);
      const media = Number(item?.mediaKmLFinal ?? item?.consumoMedioKml ?? 0);
      if (km > 0 && media > 0) return acc + km / media;
      return acc + Number(item?.litrosFinais ?? item?.litrosConsumidos ?? 0);
    }, 0);
    mediaGlobalKml =
      litrosPonderados > 0 && totalKm > 0
        ? Number((totalKm / litrosPonderados).toFixed(1))
        : totalLitros > 0 && totalKm > 0
        ? Number((totalKm / totalLitros).toFixed(1))
        : 0;
  }

  return {
    totalCorridas: lista.length,
    totalKm,
    totalTransitoMin: Math.round(totalTransitoMin),
    totalParadoMin: Math.round(totalParadoMin),
    totalTempoMin,
    totalLitros,
    totalCusto,
    vMaxGeral: Math.round(vMaxGeral),
    mediaGlobalKml
  };
}

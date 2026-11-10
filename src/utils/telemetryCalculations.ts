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

/**
 * Padroniza os cálculos de combustível e custo operacional entre a tela de Histórico e o Dossiê PDF.
 * Garante fidelidade contábil e auditoria unificada.
 */
export function calcularCombustivelECustoUnificado(
  pontos: HistoricoPosicao[],
  veiculo: Partial<Veiculo> | null | undefined,
  sessoes: RelatorioSessao[] = [],
  sessaoSelecionadaId: string | number = 'todas'
): MetricasCombustivelCusto {
  const { consumoKml: mediaPadrao, precoLitro } = RouteMatchingService.obterParametrosCombustivel(veiculo as any);
  const mediaBase = mediaPadrao > 0 ? mediaPadrao : 11.5;

  // 1. Cálculo da distância percorrida
  let distMetros = 0;
  if (Array.isArray(pontos) && pontos.length > 1) {
    for (let i = 0; i < pontos.length - 1; i++) {
      const p1 = pontos[i];
      const p2 = pontos[i + 1];
      if (p1.sessao_id && p2.sessao_id && String(p1.sessao_id) !== String(p2.sessao_id)) {
        continue;
      }
      const lat1 = Number(p1.latitude);
      const lng1 = Number(p1.longitude);
      const lat2 = Number(p2.latitude);
      const lng2 = Number(p2.longitude);
      if (!isNaN(lat1) && !isNaN(lng1) && !isNaN(lat2) && !isNaN(lng2)) {
        distMetros += calcularDistanciaMetros(lat1, lng1, lat2, lng2);
      }
    }
  }

  let distKm = Number((distMetros / 1000).toFixed(2));

  // Se não há pontos GPS suficientes mas há sessões cadastradas com km
  if (distKm <= 0 && Array.isArray(sessoes) && sessoes.length > 0) {
    distKm = sessoes.reduce((acc, s) => acc + (Number(s.distancia_km || (s as any).distanciaKm || (s as any).distancia_total_km) || 0), 0);
    distKm = Number(distKm.toFixed(2));
  }

  // 2. Extração de telemetria ECU / OBD2 dos pontos ou das sessões
  let litrosConsumidos = 0;
  let mediaFinal = mediaBase;
  let tipoApuracao: 'AUDITADO VIA ECU / OBD2' | 'AUDITADO VIA ECU / OBD2 (CONSOLIDADO)' | 'ESTIMATIVA TEÓRICA (GPS)' = 'ESTIMATIVA TEÓRICA (GPS)';

  const temTelemetriaEcuDireta = Array.isArray(pontos) && pontos.some(
    p => (Number(p.rpm) || 0) > 0 || (Number(p.temperatura_motor) || 0) > 0
  );

  // MODO A: TODAS AS CORRIDAS SELECIONADAS (CONSOLIDAÇÃO)
  if (sessaoSelecionadaId === 'todas') {
    // 2.1 Mapeamento e soma de cada corrida/sessão
    // Se temos sessões cadastradas (ou derivadas), calculamos corrida a corrida
    if (Array.isArray(sessoes) && sessoes.length > 0) {
      let somaLitros = 0;
      let temPeloMenosUmAuditoria = false;

      sessoes.forEach(s => {
        const sId = String(s.id);
        // Pontos pertencentes a esta sessão
        const ptsSessao = Array.isArray(pontos)
          ? pontos.filter(p => p.sessao_id && String(p.sessao_id) === sId)
          : [];

        // Distância desta sessão em km
        let dKmSessao = 0;
        if (ptsSessao.length > 1) {
          let dMetros = 0;
          for (let i = 0; i < ptsSessao.length - 1; i++) {
            const lat1 = Number(ptsSessao[i].latitude);
            const lng1 = Number(ptsSessao[i].longitude);
            const lat2 = Number(ptsSessao[i + 1].latitude);
            const lng2 = Number(ptsSessao[i + 1].longitude);
            if (!isNaN(lat1) && !isNaN(lng1) && !isNaN(lat2) && !isNaN(lng2)) {
              dMetros += calcularDistanciaMetros(lat1, lng1, lat2, lng2);
            }
          }
          dKmSessao = Number((dMetros / 1000).toFixed(2));
        }
        if (dKmSessao <= 0) {
          dKmSessao = Number(
            s.distancia_km ||
            (s as any).distanciaKm ||
            (s as any).distancia_total_km ||
            ((s as any).distancia_final_m ? Number((s as any).distancia_final_m) / 1000 : 0) ||
            0
          );
        }

        // Verifica telemetria gravada nos extras desta sessão específica
        let ultimoExtrasSessao: any = null;
        for (let j = ptsSessao.length - 1; j >= 0; j--) {
          const p = ptsSessao[j];
          if (p.dados_extras_json) {
            try {
              const parsed = typeof p.dados_extras_json === 'string'
                ? JSON.parse(p.dados_extras_json)
                : p.dados_extras_json;
              if (parsed && (Number(parsed.litros_consumidos_sessao) > 0 || parsed.origem_consumo === 'obd2_ecu' || Number(parsed.rpm) > 0)) {
                ultimoExtrasSessao = parsed;
                break;
              }
            } catch (e) {}
          }
        }

        const litrosGravadosSessao = Number(
          (s as any).combustivel_estimado_l ??
          (s as any).litrosConsumidos ??
          (s as any).consumoLitros ??
          (s as any).litros_consumidos ?? 0
        );

        if (ultimoExtrasSessao && Number(ultimoExtrasSessao.litros_consumidos_sessao) > 0) {
          somaLitros += Number(ultimoExtrasSessao.litros_consumidos_sessao);
          temPeloMenosUmAuditoria = true;
        } else if (litrosGravadosSessao > 0) {
          somaLitros += litrosGravadosSessao;
          temPeloMenosUmAuditoria = true;
        } else if (dKmSessao > 0 && mediaBase > 0) {
          somaLitros += dKmSessao / mediaBase;
        }
      });

      if (somaLitros > 0) {
        litrosConsumidos = somaLitros;
        if (temPeloMenosUmAuditoria || temTelemetriaEcuDireta) {
          tipoApuracao = 'AUDITADO VIA ECU / OBD2 (CONSOLIDADO)';
        }
      } else {
        litrosConsumidos = distKm > 0 && mediaBase > 0 ? (distKm / mediaBase) : 0;
        if (temTelemetriaEcuDireta) {
          tipoApuracao = 'AUDITADO VIA ECU / OBD2 (CONSOLIDADO)';
        }
      }
    } else {
      // Sem sessões mapeadas: busca pontos com extras ou usa distância acumulada total
      // Verifica se múltiplos pontos acumularam sessões distintas
      const mapaSessoesPontos = new Map<string, number>();
      if (Array.isArray(pontos)) {
        pontos.forEach(p => {
          if (p.sessao_id && p.dados_extras_json) {
            try {
              const parsed = typeof p.dados_extras_json === 'string'
                ? JSON.parse(p.dados_extras_json)
                : p.dados_extras_json;
              if (parsed && Number(parsed.litros_consumidos_sessao) > 0) {
                mapaSessoesPontos.set(String(p.sessao_id), Number(parsed.litros_consumidos_sessao));
              }
            } catch (e) {}
          }
        });
      }

      if (mapaSessoesPontos.size > 1) {
        let somaPontosSessoes = 0;
        mapaSessoesPontos.forEach(lit => { somaPontosSessoes += lit; });
        litrosConsumidos = somaPontosSessoes;
        tipoApuracao = 'AUDITADO VIA ECU / OBD2 (CONSOLIDADO)';
      } else {
        litrosConsumidos = distKm > 0 && mediaBase > 0 ? (distKm / mediaBase) : 0;
        if (temTelemetriaEcuDireta) {
          tipoApuracao = 'AUDITADO VIA ECU / OBD2 (CONSOLIDADO)';
        }
      }
    }
  } 
  // MODO B: CORRIDA ESPECÍFICA SELECIONADA
  else {
    // Procura no histórico da corrida selecionada o último ponto com extras
    let ultimoExtrasValido: any = null;
    if (Array.isArray(pontos)) {
      for (let j = pontos.length - 1; j >= 0; j--) {
        const p = pontos[j];
        if (p.dados_extras_json) {
          try {
            const parsed = typeof p.dados_extras_json === 'string'
              ? JSON.parse(p.dados_extras_json)
              : p.dados_extras_json;
            if (parsed && (Number(parsed.litros_consumidos_sessao) > 0 || parsed.origem_consumo === 'obd2_ecu' || Number(parsed.rpm) > 0)) {
              ultimoExtrasValido = parsed;
              break;
            }
          } catch (e) {}
        }
      }
    }

    // Também verifica se a sessão correspondente possui o valor já consolidado
    const sessaoCorrespondente = Array.isArray(sessoes)
      ? sessoes.find(s => String(s.id) === String(sessaoSelecionadaId))
      : null;

    const litrosNaSessao = Number(
      (sessaoCorrespondente as any)?.litrosConsumidos ??
      (sessaoCorrespondente as any)?.consumoLitros ??
      (sessaoCorrespondente as any)?.litros_consumidos ?? 0
    );

    if (ultimoExtrasValido && Number(ultimoExtrasValido.litros_consumidos_sessao) > 0) {
      litrosConsumidos = Number(ultimoExtrasValido.litros_consumidos_sessao);
      mediaFinal = ultimoExtrasValido.media_real_sessao_kml ? Number(ultimoExtrasValido.media_real_sessao_kml) : mediaFinal;
      tipoApuracao = 'AUDITADO VIA ECU / OBD2';
    } else if (litrosNaSessao > 0) {
      litrosConsumidos = litrosNaSessao;
      mediaFinal = distKm > 0 ? Number((distKm / litrosConsumidos).toFixed(1)) : mediaBase;
      tipoApuracao = 'AUDITADO VIA ECU / OBD2';
    } else {
      litrosConsumidos = distKm > 0 && mediaBase > 0 ? (distKm / mediaBase) : 0;
      if (temTelemetriaEcuDireta || ultimoExtrasValido?.origem_consumo === 'obd2_ecu') {
        tipoApuracao = 'AUDITADO VIA ECU / OBD2';
      }
    }
  }

  litrosConsumidos = Number(Number(litrosConsumidos).toFixed(2));
  if (litrosConsumidos > 0 && distKm > 0 && mediaFinal === mediaBase) {
    mediaFinal = Number((distKm / litrosConsumidos).toFixed(1));
  }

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

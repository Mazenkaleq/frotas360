import React, { useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X, FileText, Calendar, Truck, User, Fuel, Coins, Clock, Route, CheckCircle, Landmark } from 'lucide-react';
import { DossieDadosDia, FolhaDossieDia, CSS_IMPRESSAO } from '../pages/HistoricoRotas';
import { formatarNumeroSeguro } from '../services/routeMatchingService';
import { formatarDistanciaLegivel } from '../utils/formatters';

export interface ModalDossiePDFProps {
  dias: DossieDadosDia[];
  onFechar: () => void;
}

function fmtMinutosExtenso(minutos: number): string {
  if (!minutos || minutos <= 0) return '0 min';
  const h = Math.floor(minutos / 60);
  const m = Math.round(minutos % 60);
  if (h > 0) {
    return `${h}h ${m.toString().padStart(2, '0')}m`;
  }
  return `${m} min`;
}

export const ModalDossiePDF: React.FC<ModalDossiePDFProps> = ({ dias, onFechar }) => {
  // Regra "1 corrida por relatório":
  // - Corrida única (1 item): emite exatamente 1 folha A4 dedicada àquela corrida (sem folha consolidada duplicada).
  // - Múltiplas corridas (> 1 item): 1 folha por corrida + 1 folha de fechamento consolidado.
  const isCorridaUnica = dias.length === 1;
  const totalFolhas = isCorridaUnica ? 1 : dias.length + 1;

  // Normaliza os dias recebidos preservando segmentos/coordenadas casadas e valores consolidados
  const diasNormalizados = useMemo(() => {
    return dias.map(d => {
      const distKm = Number(d.distanciaKm || d.metricasConsolidadas?.distanciaKm || 0);
      const vMax = Math.round(Number(d.vMax || d.metricasConsolidadas?.velocidadeMaximaKmH || 0));
      const transitoMin = Number(d.transitoMin || d.metricasConsolidadas?.tempoTransitoMin || 0);
      const paradoMin = Number(d.paradoMin || d.metricasConsolidadas?.tempoParadoMin || 0);
      const litros = Number(d.litrosFinais ?? d.litrosConsumidos ?? d.metricasConsolidadas?.litrosConsumidos ?? 0);
      const custo = Number(d.custoTotalCorrida ?? d.custoTotalEstimado ?? d.metricasConsolidadas?.custoTotalEstimado ?? 0);
      const mediaKml = Number(d.mediaKmLFinal ?? d.consumoMedioKml ?? d.metricasConsolidadas?.consumoMedioKmL ?? 0);

      return {
        ...d,
        distanciaKm: distKm,
        vMax,
        transitoMin,
        paradoMin,
        litrosConsumidos: litros,
        litrosFinais: litros,
        custoTotalEstimado: custo,
        custoTotalCorrida: custo,
        consumoMedioKml: mediaKml,
        mediaKmLFinal: mediaKml,
        segmentosRota: d.segmentosRota,
        coordenadasTrajeto: d.coordenadasTrajeto
      };
    });
  }, [dias]);

  // Cálculos consolidados de todos os trechos/corridas do período
  const consolidado = useMemo(() => {
    let totalKm = 0;
    let totalLitros = 0;
    let totalCusto = 0;
    let totalTransitoMin = 0;
    let totalParadoMin = 0;
    let vMaxGeral = 0;

    diasNormalizados.forEach(d => {
      totalKm += Number(d.distanciaKm || 0);
      totalLitros += Number(d.litrosFinais ?? d.litrosConsumidos ?? 0);
      totalCusto += Number(d.custoTotalCorrida ?? d.custoTotalEstimado ?? 0);
      totalTransitoMin += Number(d.transitoMin || 0);
      totalParadoMin += Number(d.paradoMin || 0);
      if (Number(d.vMax || 0) > vMaxGeral) {
        vMaxGeral = Number(d.vMax);
      }
    });

    totalKm = Number(totalKm.toFixed(2));
    totalLitros = Number(totalLitros.toFixed(2));
    totalCusto = Number(totalCusto.toFixed(2));

    // Fonte única de média global sem distorção de arredondamento:
    // - Para 1 corrida, repete exatamente a média da folha individual (evita divergência entre página 1 e página 2)
    // - Para múltiplas corridas, calcula média ponderada exata pela distância de cada corrida
    let mediaGlobalKml = 0;
    if (diasNormalizados.length === 1) {
      mediaGlobalKml = Number(
        Number(diasNormalizados[0].mediaKmLFinal ?? diasNormalizados[0].consumoMedioKml ?? 0).toFixed(1)
      );
    } else {
      const litrosPonderados = diasNormalizados.reduce((acc, d) => {
        const km = Number(d.distanciaKm || 0);
        const media = Number(d.mediaKmLFinal ?? d.consumoMedioKml ?? 0);
        if (km > 0 && media > 0) return acc + km / media;
        return acc + Number(d.litrosFinais ?? d.litrosConsumidos ?? 0);
      }, 0);
      mediaGlobalKml =
        litrosPonderados > 0 && totalKm > 0
          ? Number((totalKm / litrosPonderados).toFixed(1))
          : totalLitros > 0
          ? Number((totalKm / totalLitros).toFixed(1))
          : 0;
    }

    return {
      totalKm,
      totalLitros,
      totalCusto,
      totalTransitoMin,
      totalParadoMin,
      vMaxGeral,
      mediaGlobalKml
    };
  }, [diasNormalizados]);

  const primeiroItem = diasNormalizados[0];

  return createPortal(
    <div
      id="dossie-portal"
      className="fixed inset-0 z-[3000] bg-slate-950/90 overflow-auto p-4 sm:p-8"
    >
      <style>{`
        ${CSS_IMPRESSAO}
        @media print {
          .pagina-dossie-corrida {
            page-break-after: ${isCorridaUnica ? 'auto' : 'always'};
            break-after: ${isCorridaUnica ? 'auto' : 'page'};
          }
          .pagina-resumo-consolidado {
            page-break-before: always;
            break-before: page;
            min-height: 275mm;
            box-sizing: border-box;
          }
        }
      `}</style>

      {/* Barra superior de ações na tela (não sai no papel) */}
      <div className="no-print max-w-[190mm] mx-auto mb-4 flex items-center justify-between gap-3 bg-slate-900/90 p-3 rounded-2xl border border-slate-800 shadow-xl">
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-200 font-bold">
            {isCorridaUnica ? 'Relatório Individual da Corrida' : 'Dossiê Consolidado de Corridas'}
          </span>
          <span className="text-[11px] bg-sky-500/20 text-sky-400 border border-sky-500/30 px-2 py-0.5 rounded-full font-semibold">
            {isCorridaUnica
              ? '1 corrida • 1 folha A4 (isolada)'
              : `${dias.length} corridas + 1 folha de fechamento (${totalFolhas} folhas totais)`}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl shadow-lg cursor-pointer transition-all active:scale-95"
          >
            <Printer className="w-4 h-4" /> Imprimir / Salvar PDF
          </button>
          <button
            type="button"
            onClick={onFechar}
            className="flex items-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-xl border border-slate-700 cursor-pointer transition-all"
          >
            <X className="w-4 h-4" /> Fechar
          </button>
        </div>
      </div>

      <div className="mx-auto max-w-[190mm] space-y-6 print:space-y-0">
        {/* 1. Folhas Individuais por Corrida / Trecho do Período */}
        {diasNormalizados.map((dia, idx) => (
          <div key={dia.dataYmd + '-' + idx} className="pagina-dossie-corrida">
            <FolhaDossieDia dia={{ ...dia, diaNumero: idx + 1, totalDias: totalFolhas }} />
          </div>
        ))}

        {/* 2. Folha Final - Resumo Consolidado (exibido apenas quando o relatório abranger múltiplas corridas) */}
        {!isCorridaUnica && primeiroItem && (
          <div className="pagina-resumo-consolidado folha-dossie-dia text-slate-900 shadow-2xl mb-8 print:mb-0 print:shadow-none" style={{ fontFamily: 'Arial, Helvetica, sans-serif' }}>
            <div className="p-6 space-y-4">
              {/* Cabeçalho Oficial do Resumo */}
              <header className="dossie-bloco flex items-center gap-4 border-b-2 border-slate-800 pb-3">
                {primeiroItem.tenantLogo ? (
                  <img src={primeiroItem.tenantLogo} alt="Brasão / Logo" className="w-16 h-16 object-contain" />
                ) : (
                  <div className="w-16 h-16 rounded-xl bg-slate-100 border border-slate-300 flex items-center justify-center">
                    <Landmark className="w-8 h-8 text-slate-600" />
                  </div>
                )}
                <div className="flex-1">
                  <div className="text-[11px] font-bold uppercase text-slate-600">{primeiroItem.tenantNome}</div>
                  <h1 className="text-lg font-black leading-tight text-slate-900">
                    Quadro Resumo Mensal Consolidado &amp; Fechamento
                  </h1>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded">
                      📊 Relatório Consolidado de Auditoria Operacional
                    </span>
                    <span className="text-[10px] text-slate-500">• Total de {dias.length} corridas auditadas</span>
                  </div>
                </div>
                <div className="text-right text-[10px] text-slate-600 leading-snug">
                  <div><b>Emissão:</b> {primeiroItem.emitidoEm}</div>
                  <div><b>Emitido por:</b> {primeiroItem.emitidoPor}</div>
                  <div><b>Folha:</b> {totalFolhas} / {totalFolhas} (Fechamento)</div>
                </div>
              </header>

              {/* Informações dos Ativos Homologados */}
              <section className="grid grid-cols-2 gap-3">
                <div className="dossie-bloco border border-slate-300 rounded-xl p-3 flex items-center gap-3">
                  {primeiroItem.motorista.foto ? (
                    <img src={primeiroItem.motorista.foto} alt="Condutor" className="w-16 h-16 rounded-full object-cover border-2 border-emerald-500 flex-shrink-0" />
                  ) : (
                    <div className="w-16 h-16 rounded-full border-2 border-emerald-500 bg-slate-100 flex items-center justify-center flex-shrink-0">
                      <User className="w-7 h-7 text-slate-400" />
                    </div>
                  )}
                  <div className="text-[11px] leading-snug min-w-0">
                    <div className="text-[9px] font-black uppercase text-emerald-700">Servidor / Condutor Titular</div>
                    <div className="text-sm font-black truncate">{primeiroItem.motorista.nome}</div>
                    <div><b>CPF:</b> {primeiroItem.motorista.cpf} | <b>CNH:</b> {primeiroItem.motorista.cnh}</div>
                    <div><b>Lotação:</b> {primeiroItem.motorista.lotacao}</div>
                  </div>
                </div>

                <div className="dossie-bloco border border-slate-300 rounded-xl p-3 flex items-center gap-3">
                  {primeiroItem.viatura.foto ? (
                    <img src={primeiroItem.viatura.foto} alt="Viatura" className="w-20 h-16 rounded-lg object-cover border border-slate-300 flex-shrink-0" />
                  ) : (
                    <div className="w-20 h-16 rounded-lg border border-slate-300 bg-slate-100 flex items-center justify-center flex-shrink-0">
                      <Truck className="w-7 h-7 text-slate-400" />
                    </div>
                  )}
                  <div className="text-[11px] leading-snug min-w-0">
                    <div className="text-[9px] font-black uppercase text-sky-700">Viatura Vinculada</div>
                    <div className="text-sm font-black font-mono">{primeiroItem.viatura.placa}</div>
                    <div><b>Modelo:</b> {primeiroItem.viatura.modelo} ({primeiroItem.viatura.ano})</div>
                    <div><b>Órgão:</b> {primeiroItem.viatura.orgao}</div>
                  </div>
                </div>
              </section>

              {/* Card de Totais Gerais em Destaque */}
              <section className="dossie-bloco bg-slate-50 border-2 border-slate-800 rounded-xl p-3.5">
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-700 mb-2 border-b border-slate-300 pb-1 flex items-center justify-between">
                  <span>Totais Gerais Acumulados no Período</span>
                  <span className="text-[9px] text-slate-500 font-normal">Auditado via OBD-II ECU e GPS</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
                  <div className="bg-white border border-slate-300 rounded-lg p-2 shadow-sm">
                    <div className="text-[9px] uppercase font-bold text-slate-500">Quilometragem Total</div>
                    <div className="text-base font-black text-slate-900 mt-0.5">
                      {formatarDistanciaLegivel(consolidado.totalKm, 'km')}
                    </div>
                  </div>

                  <div className="bg-white border border-slate-300 rounded-lg p-2 shadow-sm">
                    <div className="text-[9px] uppercase font-bold text-slate-500">Volume Combustível</div>
                    <div className="text-base font-black text-cyan-800 mt-0.5">
                      {formatarNumeroSeguro(consolidado.totalLitros, 2, '0,00')} L
                    </div>
                  </div>

                  <div className="bg-white border border-slate-300 rounded-lg p-2 shadow-sm">
                    <div className="text-[9px] uppercase font-bold text-slate-500">Custo Financeiro</div>
                    <div className="text-base font-black text-emerald-700 mt-0.5">
                      R$ {formatarNumeroSeguro(consolidado.totalCusto, 2, '0,00')}
                    </div>
                  </div>

                  <div className="bg-white border border-slate-300 rounded-lg p-2 shadow-sm">
                    <div className="text-[9px] uppercase font-bold text-slate-500">Média Global</div>
                    <div className="text-base font-black text-sky-800 mt-0.5">
                      {formatarNumeroSeguro(consolidado.mediaGlobalKml, 1, '11,5')} km/L
                    </div>
                  </div>

                  <div className="bg-white border border-slate-300 rounded-lg p-2 shadow-sm col-span-2 sm:col-span-1">
                    <div className="text-[9px] uppercase font-bold text-slate-500">Tempo em Movimento</div>
                    <div className="text-base font-black text-slate-800 mt-0.5">
                      {fmtMinutosExtenso(consolidado.totalTransitoMin)}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 mt-2 pt-2 border-t border-slate-200 text-[10px] text-slate-600">
                  <div>
                    <b>Tempo Total Parado / Ocioso:</b> {fmtMinutosExtenso(consolidado.totalParadoMin)}
                  </div>
                  <div className="text-right">
                    <b>Velocidade Máxima Atingida:</b> {consolidado.vMaxGeral} km/h
                  </div>
                </div>
              </section>

              {/* Tabela Sintetizada com Todas as Corridas do Mês */}
              <section className="dossie-bloco">
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-700 mb-1 border-b border-slate-300 pb-1">
                  Discriminação Cronológica das Viagens do Mês
                </div>
                <div className="border border-slate-300 rounded-lg overflow-hidden">
                  <table className="w-full text-[10px] border-collapse">
                    <thead>
                      <tr className="bg-slate-100 text-left font-bold text-slate-700">
                        <th className="border-b border-slate-300 px-2 py-1 w-10 text-center">Item</th>
                        <th className="border-b border-slate-300 px-2 py-1 w-20">Data</th>
                        <th className="border-b border-slate-300 px-2 py-1 w-24">Início / Fim</th>
                        <th className="border-b border-slate-300 px-2 py-1">Origem &rarr; Destino</th>
                        <th className="border-b border-slate-300 px-2 py-1 w-16 text-right">Distância</th>
                        <th className="border-b border-slate-300 px-2 py-1 w-14 text-right">Litros</th>
                        <th className="border-b border-slate-300 px-2 py-1 w-16 text-right">Custo (R$)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {diasNormalizados.map((d, i) => (
                        <tr key={i} className="hover:bg-slate-50">
                          <td className="px-2 py-1 text-center font-mono text-slate-500">{i + 1}</td>
                          <td className="px-2 py-1 font-bold">{d.dataExtenso}</td>
                          <td className="px-2 py-1 text-slate-600 font-mono text-[9px]">{d.inicio.split(' ')[1] || d.inicio} - {d.fim.split(' ')[1] || d.fim}</td>
                          <td className="px-2 py-1 truncate max-w-[200px]" title={`${d.origem} -> ${d.destino}`}>
                            <span className="text-slate-800">{d.origem}</span>
                            <span className="text-slate-400 mx-1">&rarr;</span>
                            <span className="text-slate-800">{d.destino}</span>
                          </td>
                          <td className="px-2 py-1 text-right font-mono font-bold">{formatarNumeroSeguro(d.distanciaKm, 2, '0,00')} km</td>
                          <td className="px-2 py-1 text-right font-mono text-cyan-800 font-bold">{formatarNumeroSeguro(d.litrosFinais ?? d.litrosConsumidos, 2, '0,00')} L</td>
                          <td className="px-2 py-1 text-right font-mono text-emerald-800 font-bold">R$ {formatarNumeroSeguro(d.custoTotalCorrida ?? d.custoTotalEstimado, 2, '0,00')}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-100 font-black text-slate-900 border-t-2 border-slate-300">
                        <td colSpan={4} className="px-2 py-1 text-right uppercase">Totalização Geral:</td>
                        <td className="px-2 py-1 text-right font-mono">{formatarNumeroSeguro(consolidado.totalKm, 2, '0,00')} km</td>
                        <td className="px-2 py-1 text-right font-mono text-cyan-900">{formatarNumeroSeguro(consolidado.totalLitros, 2, '0,00')} L</td>
                        <td className="px-2 py-1 text-right font-mono text-emerald-900">R$ {formatarNumeroSeguro(consolidado.totalCusto, 2, '0,00')}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </section>

              {/* Campo para Assinatura do Condutor e do Gestor para Homologação */}
              <section className="dossie-bloco grid grid-cols-2 gap-10 pt-8 mt-4 border-t border-slate-300">
                <div className="text-center">
                  <div className="border-t border-slate-800 pt-1 text-[11px] font-bold">
                    Assinatura do Servidor / Condutor
                  </div>
                  <div className="text-[10px] text-slate-600">{primeiroItem.motorista.nome}</div>
                  <div className="text-[9px] text-slate-400">CPF: {primeiroItem.motorista.cpf}</div>
                </div>

                <div className="text-center">
                  <div className="border-t border-slate-800 pt-1 text-[11px] font-bold">
                    Homologação do Gestor da Frota / Gabinete
                  </div>
                  <div className="text-[10px] text-slate-600">{primeiroItem.tenantNome}</div>
                  <div className="text-[9px] text-slate-400">Responsável: {primeiroItem.emitidoPor}</div>
                </div>
              </section>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
};

export default ModalDossiePDF;

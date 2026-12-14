import React, { useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X, Truck, User, Landmark } from 'lucide-react';
import { DossieDadosDia, FolhaDossieDia, CSS_IMPRESSAO } from '../pages/HistoricoRotas';
import { formatarNumeroSeguro } from '../services/routeMatchingService';
import { formatarDistanciaLegivel } from '../utils/formatters';
import { calcularTotaisGeraisCorridas } from '../utils/telemetryCalculations';

export interface ModalDossiePDFProps {
  dias: DossieDadosDia[];
  onFechar: () => void;
  periodoLabel?: string;
  motoristaFiltroLabel?: string;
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

export const ModalDossiePDF: React.FC<ModalDossiePDFProps> = ({
  dias,
  onFechar,
  periodoLabel,
  motoristaFiltroLabel
}) => {
  // Layout oficial: 1 corrida por página + última página com TOTAL GERAL DE TODAS AS CORRIDAS e assinaturas
  const totalFolhas = dias.length + 1;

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

  // Cálculos consolidados (fonte única) de todas as corridas do período/filtro selecionado
  const consolidado = useMemo(
    () => calcularTotaisGeraisCorridas(diasNormalizados),
    [diasNormalizados]
  );

  const primeiroItem = diasNormalizados[0];
  const ultimoItem = diasNormalizados[diasNormalizados.length - 1];
  const periodoExibicao = periodoLabel
    || (primeiroItem && ultimoItem
      ? (primeiroItem.dataExtenso === ultimoItem.dataExtenso
          ? primeiroItem.dataExtenso
          : `${primeiroItem.dataExtenso} a ${ultimoItem.dataExtenso}`)
      : 'Período Selecionado');

  return createPortal(
    <div
      id="dossie-portal"
      className="fixed inset-0 z-[3000] bg-slate-950/90 overflow-auto p-4 sm:p-8"
    >
      <style>{`
        ${CSS_IMPRESSAO}
        @media print {
          .pagina-dossie-corrida {
            page-break-after: always;
            break-after: page;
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
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-200 font-bold">
            Dossiê Operacional de Corridas
          </span>
          <span className="text-[11px] bg-sky-500/20 text-sky-400 border border-sky-500/30 px-2 py-0.5 rounded-full font-semibold">
            {dias.length} {dias.length === 1 ? 'corrida' : 'corridas'} (1 por página) + 1 folha de Total Geral e Assinaturas ({totalFolhas} folhas)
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
        {/* 1. Folhas Individuais — 1 Corrida por Página (com dados, mapa e total individual) */}
        {diasNormalizados.map((dia, idx) => (
          <div key={`${dia.dataYmd}-${dia.sessaoRef}-${idx}`} className="pagina-dossie-corrida">
            <FolhaDossieDia dia={{ ...dia, diaNumero: idx + 1, totalDias: totalFolhas }} />
          </div>
        ))}

        {/* 2. Última Página — TOTAL GERAL DE TODAS AS CORRIDAS + Quadro de Assinatura dos Responsáveis */}
        {primeiroItem && (
          <div className="pagina-resumo-consolidado folha-dossie-dia text-slate-900 shadow-2xl mb-8 print:mb-0 print:shadow-none" style={{ fontFamily: 'Arial, Helvetica, sans-serif' }}>
            <div className="p-6 space-y-4">
              {/* Cabeçalho Oficial do Fechamento */}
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
                    Total Geral de Todas as Corridas &amp; Homologação
                  </h1>
                  <div className="flex flex-wrap items-center gap-2 mt-0.5">
                    <span className="text-[10px] font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded">
                      Período: {periodoExibicao}
                    </span>
                    <span className="text-[10px] font-bold text-sky-800 bg-sky-100 px-2 py-0.5 rounded">
                      {dias.length} {dias.length === 1 ? 'corrida auditada' : 'corridas auditadas'}
                    </span>
                    {motoristaFiltroLabel && (
                      <span className="text-[10px] text-slate-600 font-semibold">
                        • Condutor: {motoristaFiltroLabel}
                      </span>
                    )}
                  </div>
                </div>
                <div className="text-right text-[10px] text-slate-600 leading-snug">
                  <div><b>Emissão:</b> {primeiroItem.emitidoEm}</div>
                  <div><b>Emitido por:</b> {primeiroItem.emitidoPor}</div>
                  <div><b>Folha:</b> {totalFolhas} / {totalFolhas} (Total Geral)</div>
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
                    <div className="text-[9px] font-black uppercase text-emerald-700">Servidor / Condutor</div>
                    <div className="text-sm font-black truncate">
                      {motoristaFiltroLabel || primeiroItem.motorista.nome}
                    </div>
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

              {/* Card em Destaque: TOTAL GERAL DE TODAS AS CORRIDAS */}
              <section className="dossie-bloco bg-slate-50 border-2 border-slate-800 rounded-xl p-3.5">
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-800 mb-2 border-b border-slate-300 pb-1 flex items-center justify-between">
                  <span>TOTAL GERAL DE TODAS AS CORRIDAS ({periodoExibicao})</span>
                  <span className="text-[9px] text-slate-500 font-normal">Auditado via OBD-II ECU &amp; GPS</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
                  <div className="bg-white border border-slate-300 rounded-lg p-2.5 shadow-sm">
                    <div className="text-[9px] uppercase font-bold text-slate-500">Distância Total</div>
                    <div className="text-base font-black text-slate-900 mt-0.5">
                      {formatarDistanciaLegivel(consolidado.totalKm, 'km')}
                    </div>
                    <div className="text-[9px] text-slate-500 mt-0.5">
                      {consolidado.totalCorridas} {consolidado.totalCorridas === 1 ? 'corrida' : 'corridas'}
                    </div>
                  </div>

                  <div className="bg-white border border-slate-300 rounded-lg p-2.5 shadow-sm">
                    <div className="text-[9px] uppercase font-bold text-slate-500">Tempo Total</div>
                    <div className="text-base font-black text-slate-900 mt-0.5">
                      {fmtMinutosExtenso(consolidado.totalTempoMin)}
                    </div>
                    <div className="text-[9px] text-slate-500 mt-0.5">
                      Trânsito: {fmtMinutosExtenso(consolidado.totalTransitoMin)} • Parado: {fmtMinutosExtenso(consolidado.totalParadoMin)}
                    </div>
                  </div>

                  <div className="bg-white border border-slate-300 rounded-lg p-2.5 shadow-sm">
                    <div className="text-[9px] uppercase font-bold text-slate-500">Combustível Total</div>
                    <div className="text-base font-black text-cyan-800 mt-0.5">
                      {formatarNumeroSeguro(consolidado.totalLitros, 2, '0,00')} L
                    </div>
                    <div className="text-[9px] text-sky-700 font-semibold mt-0.5">
                      Média Global: {formatarNumeroSeguro(consolidado.mediaGlobalKml, 1, '11,5')} km/L
                    </div>
                  </div>

                  <div className="bg-white border border-slate-300 rounded-lg p-2.5 shadow-sm">
                    <div className="text-[9px] uppercase font-bold text-slate-500">Custo Operacional Total</div>
                    <div className="text-base font-black text-emerald-700 mt-0.5">
                      R$ {formatarNumeroSeguro(consolidado.totalCusto, 2, '0,00')}
                    </div>
                    <div className="text-[9px] text-slate-500 mt-0.5">
                      Vel. Máx.: {consolidado.vMaxGeral} km/h
                    </div>
                  </div>
                </div>
              </section>

              {/* Tabela Cronológica de Todas as Corridas do Período/Filtro */}
              <section className="dossie-bloco">
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-700 mb-1 border-b border-slate-300 pb-1">
                  Discriminação Cronológica das Corridas do Período ({periodoExibicao})
                </div>
                <div className="border border-slate-300 rounded-lg overflow-hidden">
                  <table className="w-full text-[9.5px] border-collapse">
                    <thead>
                      <tr className="bg-slate-100 text-left font-bold text-slate-700">
                        <th className="border-b border-slate-300 px-1.5 py-1.5 text-center whitespace-nowrap">#</th>
                        <th className="border-b border-slate-300 px-1.5 py-1.5 whitespace-nowrap">Data</th>
                        <th className="border-b border-slate-300 px-1.5 py-1.5 whitespace-nowrap">Início / Fim</th>
                        <th className="border-b border-slate-300 px-1.5 py-1.5">Origem &rarr; Destino</th>
                        <th className="border-b border-slate-300 px-1.5 py-1.5 text-right whitespace-nowrap">Tempo</th>
                        <th className="border-b border-slate-300 px-1.5 py-1.5 text-right whitespace-nowrap">Distância</th>
                        <th className="border-b border-slate-300 px-1.5 py-1.5 text-right whitespace-nowrap">Litros</th>
                        <th className="border-b border-slate-300 px-1.5 py-1.5 text-right whitespace-nowrap">Custo (R$)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {diasNormalizados.map((d, i) => {
                        const tempoCorridaMin = Math.round(Number(d.transitoMin || 0) + Number(d.paradoMin || 0));
                        const horaIni = (d.inicio.split(' ')[1] || d.inicio).replace(/,$/, '');
                        const horaFim = (d.fim.split(' ')[1] || d.fim).replace(/,$/, '');
                        return (
                          <tr key={i} className="hover:bg-slate-50">
                            <td className="px-1.5 py-1 text-center font-mono text-slate-500 whitespace-nowrap">{i + 1}</td>
                            <td className="px-1.5 py-1 font-bold whitespace-nowrap">{d.dataExtenso}</td>
                            <td className="px-1.5 py-1 text-slate-600 font-mono text-[9px] whitespace-nowrap">{horaIni} - {horaFim}</td>
                            <td className="px-1.5 py-1 truncate max-w-[145px]" title={`${d.origem} -> ${d.destino}`}>
                              <span className="text-slate-800">{d.origem}</span>
                              <span className="text-slate-400 mx-1">&rarr;</span>
                              <span className="text-slate-800">{d.destino}</span>
                            </td>
                            <td className="px-1.5 py-1 text-right font-mono text-slate-700 whitespace-nowrap tabular-nums">
                              {d.duracaoRealTexto || fmtMinutosExtenso(tempoCorridaMin)}
                            </td>
                            <td className="px-1.5 py-1 text-right font-mono font-bold whitespace-nowrap tabular-nums">
                              {formatarDistanciaLegivel(d.distanciaKm, 'km')}
                            </td>
                            <td className="px-1.5 py-1 text-right font-mono text-cyan-800 font-bold whitespace-nowrap tabular-nums">
                              {formatarNumeroSeguro(d.litrosFinais ?? d.litrosConsumidos, 2, '0,00')}&nbsp;L
                            </td>
                            <td className="px-1.5 py-1 text-right font-mono text-emerald-800 font-bold whitespace-nowrap tabular-nums">
                              R$&nbsp;{formatarNumeroSeguro(d.custoTotalCorrida ?? d.custoTotalEstimado, 2, '0,00')}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-100 font-black text-slate-900 border-t-2 border-slate-300">
                        <td colSpan={4} className="px-1.5 py-1.5 text-right uppercase whitespace-nowrap">Total Geral:</td>
                        <td className="px-1.5 py-1.5 text-right font-mono whitespace-nowrap tabular-nums">{fmtMinutosExtenso(consolidado.totalTempoMin)}</td>
                        <td className="px-1.5 py-1.5 text-right font-mono whitespace-nowrap tabular-nums">{formatarDistanciaLegivel(consolidado.totalKm, 'km')}</td>
                        <td className="px-1.5 py-1.5 text-right font-mono text-cyan-900 whitespace-nowrap tabular-nums">{formatarNumeroSeguro(consolidado.totalLitros, 2, '0,00')}&nbsp;L</td>
                        <td className="px-1.5 py-1.5 text-right font-mono text-emerald-900 whitespace-nowrap tabular-nums">R$&nbsp;{formatarNumeroSeguro(consolidado.totalCusto, 2, '0,00')}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </section>

              {/* Quadro de Assinatura dos Responsáveis */}
              <section className="dossie-bloco border border-slate-300 rounded-xl p-4 mt-4 bg-white">
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-700 mb-2 border-b border-slate-200 pb-1 flex items-center justify-between">
                  <span>Quadro de Assinatura dos Responsáveis</span>
                  <span className="text-[9px] font-normal text-slate-500">Emissão: {primeiroItem.emitidoEm}</span>
                </div>
                <p className="text-[10px] text-slate-600 mb-8 leading-relaxed">
                  Declaramos para os devidos fins de controle operacional e auditoria que os deslocamentos, horários, quilometragens e estimativas de consumo registrados neste Dossiê correspondem às atividades executadas no período de <b>{periodoExibicao}</b>.
                </p>
                <div className="grid grid-cols-2 gap-10 pt-4">
                  <div className="text-center">
                    <div className="border-t border-slate-800 pt-1.5 text-[11px] font-bold">
                      Servidor / Condutor Responsável
                    </div>
                    <div className="text-[10px] text-slate-700 font-semibold">
                      {motoristaFiltroLabel || primeiroItem.motorista.nome}
                    </div>
                    <div className="text-[9px] text-slate-500">CPF: {primeiroItem.motorista.cpf}</div>
                  </div>

                  <div className="text-center">
                    <div className="border-t border-slate-800 pt-1.5 text-[11px] font-bold">
                      Gestor da Frota / Homologação
                    </div>
                    <div className="text-[10px] text-slate-700 font-semibold">{primeiroItem.tenantNome}</div>
                    <div className="text-[9px] text-slate-500">Responsável: {primeiroItem.emitidoPor}</div>
                  </div>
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

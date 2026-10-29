import { MetricasConsolidadasViagem, STATUS_ROTULOS } from '../types';
import { formatarNumeroSeguro } from '../services/routeMatchingService';

/**
 * Utilitário de formatação e padronização para relatórios, dossiês e exportações PDF
 */
export interface ParametrosRelatorioPdf {
  titulo: string;
  subtitulo?: string;
  tenantNome: string;
  emitidoPor: string;
  emitidoEm: string;
  viatura: {
    placa: string;
    modelo: string;
    ano?: string | number;
    chassi?: string;
    departamento?: string;
  };
  condutor?: {
    nome: string;
    cpf?: string;
    cnh?: string;
    matricula?: string;
  };
  metricas: MetricasConsolidadasViagem;
  statusOperacional?: keyof typeof STATUS_ROTULOS;
  observacoes?: string[];
}

export function formatarMetricasPdf(m: MetricasConsolidadasViagem) {
  return {
    distanciaFormatada: `${formatarNumeroSeguro(m?.distanciaKm, 2, '0,00')} km`,
    tempoTransitoFormatado: `${Math.floor((Number(m?.tempoTransitoMin) || 0) / 60)}h ${((Number(m?.tempoTransitoMin) || 0) % 60).toString().padStart(2, '0')}m`,
    tempoParadoFormatado: `${Math.floor((Number(m?.tempoParadoMin) || 0) / 60)}h ${((Number(m?.tempoParadoMin) || 0) % 60).toString().padStart(2, '0')}m`,
    velocidadeMaximaFormatada: `${Math.round(Number(m?.velocidadeMaximaKmH) || 0)} km/h`,
    velocidadeMediaFormatada: `${formatarNumeroSeguro(m?.velocidadeMediaKmH, 1, '0,0')} km/h`,
    consumoMedioFormatado: (m?.consumoMedioKmL !== null && m?.consumoMedioKmL !== undefined) ? `${formatarNumeroSeguro(m.consumoMedioKmL, 1, '12,0')} km/L` : '—',
    tempMotorMaxFormatada: (m?.tempMotorMax !== null && m?.tempMotorMax !== undefined) ? `${Math.round(Number(m.tempMotorMax))} °C` : '—',
    rpmMaximoFormatado: (m?.rpmMaximo !== null && m?.rpmMaximo !== undefined) ? `${Math.round(Number(m.rpmMaximo))} RPM` : '—',
    tensaoBateriaMinFormatada: (m?.tensaoBateriaMin !== null && m?.tensaoBateriaMin !== undefined) ? `${formatarNumeroSeguro(m.tensaoBateriaMin, 1, '0,0')} V` : '—',
    statusSuperaquecimento: m?.alertaSuperaquecimento ? 'ALERTA: Superaquecimento Detectado' : 'Normal / Estável'
  };
}

export function obterRotuloStatusPdf(status?: keyof typeof STATUS_ROTULOS) {
  if (!status || !STATUS_ROTULOS[status]) {
    return STATUS_ROTULOS.desligado;
  }
  return STATUS_ROTULOS[status];
}

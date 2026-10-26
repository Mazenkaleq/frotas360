import { MetricasConsolidadasViagem, STATUS_ROTULOS } from '../types';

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
    distanciaFormatada: `${m.distanciaKm.toFixed(2)} km`,
    tempoTransitoFormatado: `${Math.floor(m.tempoTransitoMin / 60)}h ${(m.tempoTransitoMin % 60).toString().padStart(2, '0')}m`,
    tempoParadoFormatado: `${Math.floor(m.tempoParadoMin / 60)}h ${(m.tempoParadoMin % 60).toString().padStart(2, '0')}m`,
    velocidadeMaximaFormatada: `${Math.round(m.velocidadeMaximaKmH)} km/h`,
    velocidadeMediaFormatada: `${m.velocidadeMediaKmH.toFixed(1)} km/h`,
    consumoMedioFormatado: m.consumoMedioKmL !== null ? `${m.consumoMedioKmL.toFixed(1)} km/L` : '—',
    tempMotorMaxFormatada: m.tempMotorMax !== null ? `${Math.round(m.tempMotorMax)} °C` : '—',
    rpmMaximoFormatado: m.rpmMaximo !== null ? `${Math.round(m.rpmMaximo)} RPM` : '—',
    tensaoBateriaMinFormatada: m.tensaoBateriaMin !== null ? `${m.tensaoBateriaMin.toFixed(1)} V` : '—',
    statusSuperaquecimento: m.alertaSuperaquecimento ? 'ALERTA: Superaquecimento Detectado' : 'Normal / Estável'
  };
}

export function obterRotuloStatusPdf(status?: keyof typeof STATUS_ROTULOS) {
  if (!status || !STATUS_ROTULOS[status]) {
    return STATUS_ROTULOS.desligado;
  }
  return STATUS_ROTULOS[status];
}

import React, { useEffect, useState } from 'react';
import { executarAutoDetectZeroTouch, ViaturaDetectada } from '../services/zeroTouchService';

export default function TelaInicialCondutor() {
  const [carregandoAuto, setCarregandoAuto] = useState<boolean>(true);
  const [viaturaAtiva, setViaturaAtiva] = useState<ViaturaDetectada | null>(null);

  useEffect(() => {
    async function iniciarZeroTouch() {
      // Recupera o ID ou Token do motorista logado no armazenamento local
      const motoristaLogadoId = localStorage.getItem('frotas_motorista_id') || 'MAZEN_NAFI';

      // Aguarda 1 segundo para garantir que os serviços nativos do Capacitor subiram
      setTimeout(async () => {
        const resultado = await executarAutoDetectZeroTouch(motoristaLogadoId);

        if (resultado && resultado.placa) {
          // Sucesso! Viatura identificada automaticamente por proximidade do OBD2
          setViaturaAtiva(resultado);
          // Pula direto para a tela de monitoramento/trajeto ativa
          window.location.href = `/monitoramento?placa=${resultado.placa}`;
        } else {
          // Caso o Bluetooth demore ou não encontre, libera a tela de contingência (QR Code / Manual)
          setCarregandoAuto(false);
        }
      }, 1000);
    }

    iniciarZeroTouch();
  }, []);

  if (carregandoAuto) {
    return (
      <div className="flex flex-col items-center justify-center h-screen bg-slate-950 text-white">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-emerald-500 mb-4"></div>
        <p className="text-lg font-semibold">Procurando Viatura Próxima (Zero-Touch)...</p>
        <p className="text-sm text-slate-400 mt-2">Conectando ao OBD2 Bluetooth do veículo...</p>
      </div>
    );
  }

  // Se não conectar automaticamente, exibe a tela normal de QR Code como contingência
  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-slate-900 text-white p-4">
      <div className="w-full max-w-md bg-slate-950 border border-slate-800 rounded-3xl p-6 text-center shadow-2xl">
        <h2 className="text-xl font-bold text-emerald-400 mb-2">Identificação de Viatura</h2>
        <p className="text-xs text-slate-400 mb-6">
          Nenhuma viatura pareada detectada por proximidade. Aponte a câmera para o QR Code ou selecione manualmente.
        </p>
        <button
          onClick={() => { window.location.href = '/condutor'; }}
          className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-2xl shadow-lg transition-all"
        >
          Escanear QR Code da Viatura
        </button>
      </div>
    </div>
  );
}


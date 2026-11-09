function CloudLightningIcon(props: any) {
  return <Database {...props} />;
}

import React, { useState, useEffect } from 'react';
import { 
  Palette, 
  Save, 
  RotateCcw, 
  Image as ImageIcon, 
  Sparkles, 
  Check, 
  CheckCircle2, 
  ShieldAlert, 
  Layers,
  Globe,
  Sliders,
  Database,
  Server,
  Cpu,
  Clock
} from 'lucide-react';
import { dbRouter, DatabaseProvider } from '../services/fleetDatabaseRouter';
import { useStore } from '../store/useStore';
import { useTheme } from '../context/ThemeContext';
import { usePermission } from '../hooks/usePermission';

// Paletas corporativas pré-definidas para facilidade do gestor
const PRESET_PALETAS = [
  {
    nome: 'Sky Executive (Padrão)',
    primaria: '#0284c7',
    secundaria: '#4f46e5',
    destaque: '#10b981'
  },
  {
    nome: 'Cyber Emerald',
    primaria: '#059669',
    secundaria: '#0d9488',
    destaque: '#38bdf8'
  },
  {
    nome: 'Electric Violet',
    primaria: '#7c3aed',
    secundaria: '#2563eb',
    destaque: '#f59e0b'
  },
  {
    nome: 'Titanium Gold',
    primaria: '#d97706',
    secundaria: '#ea580c',
    destaque: '#10b981'
  },
  {
    nome: 'Crimson Tech',
    primaria: '#e11d48',
    secundaria: '#9333ea',
    destaque: '#06b6d4'
  }
];

export const ParametrizacaoVisual: React.FC = () => {
  const { parametrizacao, salvarParametros, resetarParametros } = useTheme();
  const podeEditar = usePermission('parametrizacao_visual', 'pode_editar');

  const [nomeSistema, setNomeSistema] = useState(parametrizacao.nome_sistema || 'Frotas 360');
  const [logoUrl, setLogoUrl] = useState(parametrizacao.logo_url || '');
  const [faviconUrl, setFaviconUrl] = useState(parametrizacao.favicon_url || '');
  const [corPrimaria, setCorPrimaria] = useState(parametrizacao.cor_primaria || '#0284c7');
  const [corSecundaria, setCorSecundaria] = useState(parametrizacao.cor_secundaria || '#4f46e5');
  const [corDestaque, setCorDestaque] = useState(parametrizacao.cor_destaque || '#10b981');
  const [modoPadraoTema, setModoPadraoTema] = useState<'dark' | 'light' | 'system'>(parametrizacao.modo_padrao_tema || 'dark');
  const [formData, setFormData] = useState({
    tempo_alerta_parada_minutos: Number(parametrizacao?.tempo_alerta_parada_minutos ?? 10),
    modo_operacao_corridas: parametrizacao?.modo_operacao_corridas || 'hibrido',
    tempo_tolerancia_desligado_minutos: Number(parametrizacao?.tempo_tolerancia_desligado_minutos ?? 10),
    modo_encerramento_viagem: (parametrizacao?.modo_encerramento_viagem as 'MODO_A_PARADAS' | 'MODO_B_IMEDIATO') || 'MODO_B_IMEDIATO',
    tolerancia_motor_desligado_minutos: Number(parametrizacao?.tolerancia_motor_desligado_minutos ?? parametrizacao?.tempo_tolerancia_desligado_minutos ?? 10)
  });

  useEffect(() => {
    if (parametrizacao) {
      setNomeSistema(parametrizacao.nome_sistema || 'Frotas 360');
      setLogoUrl(parametrizacao.logo_url || '');
      setFaviconUrl(parametrizacao.favicon_url || '');
      setCorPrimaria(parametrizacao.cor_primaria || '#0284c7');
      setCorSecundaria(parametrizacao.cor_secundaria || '#4f46e5');
      setCorDestaque(parametrizacao.cor_destaque || '#10b981');
      setModoPadraoTema(parametrizacao.modo_padrao_tema || 'dark');
      setFormData(prev => ({
        ...prev,
        tempo_alerta_parada_minutos: Number(parametrizacao?.tempo_alerta_parada_minutos ?? 10),
        modo_operacao_corridas: parametrizacao?.modo_operacao_corridas || 'hibrido',
        tempo_tolerancia_desligado_minutos: Number(parametrizacao?.tempo_tolerancia_desligado_minutos ?? 10),
        modo_encerramento_viagem: (parametrizacao?.modo_encerramento_viagem as 'MODO_A_PARADAS' | 'MODO_B_IMEDIATO') || 'MODO_B_IMEDIATO',
        tolerancia_motor_desligado_minutos: Number(parametrizacao?.tolerancia_motor_desligado_minutos ?? parametrizacao?.tempo_tolerancia_desligado_minutos ?? 10)
      }));
    }
  }, [parametrizacao]);

  const { usuarioAtual } = useStore();
  const [provedorDb, setProvedorDb] = useState<DatabaseProvider>(() => dbRouter.getActiveProvider());

  useEffect(() => {
    const handleDbChange = () => setProvedorDb(dbRouter.getActiveProvider());
    window.addEventListener('frotas360-db-provider-changed', handleDbChange);
    return () => window.removeEventListener('frotas360-db-provider-changed', handleDbChange);
  }, []);

  const handleTrocarProvedor = (novo: DatabaseProvider) => {
    dbRouter.setProvider(novo);
    setProvedorDb(novo);
    const nomes: Record<DatabaseProvider, string> = {
      d1: 'Cloudflare D1',
      dual: 'Dual-Engine (D1 + Supabase)',
      supabase: 'Supabase PostgreSQL'
    };
    setMensagem(`Motor de dados alterado para: ${nomes[novo]}`);
    setTimeout(() => setMensagem(null), 4000);
  };

  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState<string | null>(null);

  // Aplica preset
  const aplicarPreset = (p: typeof PRESET_PALETAS[0]) => {
    setCorPrimaria(p.primaria);
    setCorSecundaria(p.secundaria);
    setCorDestaque(p.destaque);
  };

  // Upload local simulado convertendo imagem para DataURL base64
  const handleUploadLogo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setLogoUrl(reader.result);
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSalvar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!podeEditar) return;

    try {
      setSalvando(true);
      setMensagem(null);
      const ok = await salvarParametros({
        nome_sistema: nomeSistema,
        logo_url: logoUrl,
        favicon_url: faviconUrl,
        cor_primaria: corPrimaria,
        cor_secundaria: corSecundaria,
        cor_destaque: corDestaque,
        modo_padrao_tema: modoPadraoTema,
        tempo_alerta_parada_minutos: formData.tempo_alerta_parada_minutos,
        modo_operacao_corridas: formData.modo_operacao_corridas || 'hibrido',
        tempo_tolerancia_desligado_minutos: Number(formData.tempo_tolerancia_desligado_minutos ?? 10),
        modo_encerramento_viagem: formData.modo_encerramento_viagem || 'MODO_B_IMEDIATO',
        tolerancia_motor_desligado_minutos: Number(formData.tolerancia_motor_desligado_minutos ?? formData.tempo_tolerancia_desligado_minutos ?? 10)
      });

      if (ok) {
        setMensagem('Parametrização White-Label salva e aplicada instantaneamente em tempo real!');
        setTimeout(() => setMensagem(null), 5000);
      }
    } finally {
      setSalvando(false);
    }
  };

  const handleReset = async () => {
    if (window.confirm('Deseja restaurar as cores e logo padrão de fábrica?')) {
      await resetarParametros();
      setNomeSistema('Frotas 360 Enterprise');
      setCorPrimaria('#0284c7');
      setCorSecundaria('#4f46e5');
      setCorDestaque('#10b981');
      setLogoUrl('https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?w=160&auto=format&fit=crop&q=80');
      setFormData({
        tempo_alerta_parada_minutos: 10,
        modo_operacao_corridas: 'hibrido',
        tempo_tolerancia_desligado_minutos: 10,
        modo_encerramento_viagem: 'MODO_B_IMEDIATO',
        tolerancia_motor_desligado_minutos: 10
      });
      setMensagem('Configurações padrão restauradas.');
      setTimeout(() => setMensagem(null), 4000);
    }
  };

  return (
    <div className="space-y-6 pb-12 animate-fadeIn max-w-6xl mx-auto">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900/60 p-5 rounded-2xl border border-slate-800 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-pink-500/10 border border-pink-500/30 rounded-xl">
            <Palette className="w-6 h-6 text-pink-400" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-white tracking-tight">
              Parametrização Visual White-Label
            </h1>
            <p className="text-sm text-slate-400">
              Personalize a identidade corporativa do SaaS (cores, tipografia, logomarca e branding) sem recompilar o código
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleReset}
            disabled={!podeEditar}
            className="flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 active:scale-95 transition-all rounded-xl border border-slate-700"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Restaurar Padrão</span>
          </button>

          <button
            type="button"
            onClick={handleSalvar}
            disabled={salvando || !podeEditar}
            className={`flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white rounded-xl shadow-lg transition-all active:scale-95 ${
              podeEditar
                ? 'bg-brand-primary hover:bg-brand-primary-hover shadow-brand-primary/25'
                : 'bg-slate-800 text-slate-500 cursor-not-allowed'
            }`}
          >
            {salvando ? (
              <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <Save className="w-4 h-4" />
            )}
            <span>Salvar Parâmetros</span>
          </button>
        </div>
      </div>

      {/* Alerta de Feedback */}
      {mensagem && (
        <div className="flex items-center gap-3 p-4 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-emerald-400 text-sm animate-fadeIn">
          <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
          <span>{mensagem}</span>
        </div>
      )}

      {!podeEditar && (
        <div className="flex items-center gap-2 p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-amber-300 text-xs">
          <ShieldAlert className="w-4 h-4 flex-shrink-0" />
          <span>Somente usuários com privilégio de edição no módulo de parametrização podem alterar o branding visual.</span>
        </div>
      )}

      {/* Grid de Configuração */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Painel de Formulários */}
        <div className="lg:col-span-7 space-y-6">
          {/* 🎛️ Motor de Dados & Persistência (Chave Comutadora) */}
          <div className="bg-slate-900/60 p-6 rounded-2xl border border-slate-800 backdrop-blur-md space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-sky-500/10 border border-sky-500/30 rounded-xl text-sky-400">
                  <Database className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-white flex items-center gap-2">
                    <span>Motor de Dados & Persistência</span>
                    <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-brand-primary/20 text-brand-primary border border-brand-primary/30">
                      Chave Comutadora
                    </span>
                  </h2>
                  <p className="text-xs text-slate-400">
                    Selecione o provedor de banco de dados ativo para leitura e espelhamento em tempo real
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              {/* Opção 1: Cloudflare D1 */}
              <button
                type="button"
                onClick={() => handleTrocarProvedor('d1')}
                className={`p-4 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-3 ${
                  provedorDb === 'd1'
                    ? 'bg-sky-500/15 border-sky-500/60 shadow-lg shadow-sky-500/10 text-white'
                    : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <CloudLightningIcon className="w-4 h-4 text-sky-400" />
                    <span className="text-xs font-bold uppercase tracking-wider">Cloudflare D1</span>
                  </div>
                  {provedorDb === 'd1' && <Check className="w-4 h-4 text-sky-400" />}
                </div>
                <p className="text-[11px] leading-relaxed opacity-80">
                  SQLite distribuído na borda da Cloudflare. Alta velocidade e ultrabaixa latência.
                </p>
                <div className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 border border-slate-800 w-fit">
                  db: 'd1'
                </div>
              </button>

              {/* Opção 2: Dual-Engine */}
              <button
                type="button"
                onClick={() => handleTrocarProvedor('dual')}
                className={`p-4 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-3 ${
                  provedorDb === 'dual'
                    ? 'bg-amber-500/15 border-amber-500/60 shadow-lg shadow-amber-500/10 text-white'
                    : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Server className="w-4 h-4 text-amber-400" />
                    <span className="text-xs font-bold uppercase tracking-wider">Dual-Engine</span>
                  </div>
                  {provedorDb === 'dual' && <Check className="w-4 h-4 text-amber-400" />}
                </div>
                <p className="text-[11px] leading-relaxed opacity-80">
                  D1 primário com espelhamento assíncrono transparente para o Supabase PostgreSQL.
                </p>
                <div className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 border border-slate-800 w-fit text-amber-300">
                  db: 'dual' (Recomendado)
                </div>
              </button>

              {/* Opção 3: Supabase */}
              <button
                type="button"
                onClick={() => handleTrocarProvedor('supabase')}
                className={`p-4 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-3 ${
                  provedorDb === 'supabase'
                    ? 'bg-emerald-500/15 border-emerald-500/60 shadow-lg shadow-emerald-500/10 text-white'
                    : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-emerald-400" />
                    <span className="text-xs font-bold uppercase tracking-wider">Supabase</span>
                  </div>
                  {provedorDb === 'supabase' && <Check className="w-4 h-4 text-emerald-400" />}
                </div>
                <p className="text-[11px] leading-relaxed opacity-80">
                  PostgreSQL nativo com fallback automático para Cloudflare D1 em caso de oscilação.
                </p>
                <div className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 border border-slate-800 w-fit text-emerald-300">
                  db: 'supabase'
                </div>
              </button>
            </div>
          </div>

          {/* Identidade da Marca */}
          <div className="bg-slate-900/60 p-6 rounded-2xl border border-slate-800 backdrop-blur-md space-y-5">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-800">
              <Sparkles className="w-5 h-5 text-brand-primary" />
              <h2 className="text-base font-bold text-white">Identidade Corporativa & Branding</h2>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                  Nome do Sistema / Solução White-Label
                </label>
                <input
                  type="text"
                  value={nomeSistema}
                  onChange={e => setNomeSistema(e.target.value)}
                  placeholder="Ex: Frotas 360, Rastreamento Corporativo"
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-600 focus:outline-none focus:border-brand-primary transition-colors"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                  URL da Logomarca (SVG ou PNG Transparente)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={logoUrl}
                    onChange={e => setLogoUrl(e.target.value)}
                    placeholder="https://exemplo.com/logo.png ou Data URL"
                    className="flex-1 px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-600 focus:outline-none focus:border-brand-primary transition-colors"
                  />
                  <label className="flex items-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium rounded-xl border border-slate-700 cursor-pointer transition-colors">
                    <ImageIcon className="w-4 h-4 text-sky-400" />
                    <span>Upload</span>
                    <input type="file" accept="image/*" onChange={handleUploadLogo} className="hidden" />
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                  Favicon URL (Ícone da Aba)
                </label>
                <input
                  type="text"
                  value={faviconUrl}
                  onChange={e => setFaviconUrl(e.target.value)}
                  placeholder="data:image/svg+xml,... ou URL .ico/.svg"
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-sm text-white placeholder-slate-600 focus:outline-none focus:border-brand-primary transition-colors font-mono text-xs"
                />
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-slate-300">
                  Tolerância de Veículo Parado (Minutos)
                </label>
                <select
                  name="tempo_alerta_parada_minutos"
                  value={formData.tempo_alerta_parada_minutos || 10}
                  onChange={(e) => setFormData({ ...formData, tempo_alerta_parada_minutos: Number(e.target.value) })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg p-2.5 text-white"
                >
                  <option value={5}>5 minutos</option>
                  <option value={10}>10 minutos (Padrão)</option>
                  <option value={15}>15 minutos</option>
                  <option value={20}>20 minutos</option>
                  <option value={30}>30 minutos</option>
                  <option value={45}>45 minutos</option>
                  <option value={60}>60 minutos</option>
                </select>
                <p className="text-xs text-slate-400">
                  Tempo contínuo sem deslocamento para o sistema classificar o veículo em parada prolongada.
                </p>
              </div>

              {/* Modo de Operação de Corridas */}
              <div className="space-y-4 pt-2 border-t border-slate-800">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-bold text-white flex items-center gap-2">
                    <Clock className="w-4 h-4 text-sky-400" />
                    Modo de Operação de Corridas (Encerramento de Sessão)
                  </label>
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-800 text-sky-300 border border-slate-700">
                    {formData.modo_encerramento_viagem === 'MODO_A_PARADAS' ? 'Modo A Ativo' : 'Modo B Ativo'}
                  </span>
                </div>

                {/* Chave Seletora Operacional: Modo A vs Modo B */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div
                    onClick={() => setFormData(prev => ({ ...prev, modo_encerramento_viagem: 'MODO_A_PARADAS' }))}
                    className={`cursor-pointer p-4 rounded-xl border transition-all ${
                      formData.modo_encerramento_viagem === 'MODO_A_PARADAS'
                        ? 'bg-sky-500/10 border-sky-500 ring-1 ring-sky-500/50 shadow-lg shadow-sky-500/10'
                        : 'bg-slate-800/40 border-slate-750 hover:bg-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="radio"
                        name="modo_encerramento_viagem"
                        checked={formData.modo_encerramento_viagem === 'MODO_A_PARADAS'}
                        onChange={() => setFormData(prev => ({ ...prev, modo_encerramento_viagem: 'MODO_A_PARADAS' }))}
                        className="mt-1 text-sky-500 focus:ring-sky-500"
                      />
                      <div className="space-y-1">
                        <span className="text-sm font-bold text-white block">
                          Modo A: Rota Unificada (Agrupa paradas rápidas no mesmo Dossiê)
                        </span>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          Ao desligar o motor (<span className="text-slate-300 font-mono">RPM = 0</span>), o sistema registra evento de <strong className="text-amber-400">PARADA</strong> e aguarda a tolerância configurada. Ao religar dentro do prazo, mantém a <strong className="text-sky-300">mesma sessão contínua</strong> sem fragmentar o dossiê.
                        </p>
                      </div>
                    </div>
                  </div>

                  <div
                    onClick={() => setFormData(prev => ({ ...prev, modo_encerramento_viagem: 'MODO_B_IMEDIATO' }))}
                    className={`cursor-pointer p-4 rounded-xl border transition-all ${
                      formData.modo_encerramento_viagem === 'MODO_B_IMEDIATO'
                        ? 'bg-emerald-500/10 border-emerald-500 ring-1 ring-emerald-500/50 shadow-lg shadow-emerald-500/10'
                        : 'bg-slate-800/40 border-slate-750 hover:bg-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="radio"
                        name="modo_encerramento_viagem"
                        checked={formData.modo_encerramento_viagem === 'MODO_B_IMEDIATO'}
                        onChange={() => setFormData(prev => ({ ...prev, modo_encerramento_viagem: 'MODO_B_IMEDIATO' }))}
                        className="mt-1 text-emerald-500 focus:ring-emerald-500"
                      />
                      <div className="space-y-1">
                        <span className="text-sm font-bold text-white block">
                          Modo B: Corte por Ignição (Encerra a cada desligamento do motor)
                        </span>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          Desligou o motor (<span className="text-slate-300 font-mono">RPM = 0</span>), encerra e consolida a corrida no ato, tocando beep de conclusão e liberando a viatura. Ao religar, abre uma nova corrida com novo ID de sessão.
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                  <div className="space-y-2">
                    <label className="text-sm font-medium text-slate-300">
                      Gatilho de Disparo de Início/Fim
                    </label>
                    <select
                      name="modo_operacao_corridas"
                      value={formData.modo_operacao_corridas || 'hibrido'}
                      onChange={(e) => setFormData({ ...formData, modo_operacao_corridas: e.target.value as any })}
                      className="w-full bg-slate-800 border border-slate-700 rounded-lg p-2.5 text-white text-sm"
                    >
                      <option value="hibrido">Híbrido (Manual + Zero-Touch Automático) [Recomendado]</option>
                      <option value="automatico">100% Automático Zero-Touch (Ignora botões manuais)</option>
                      <option value="manual">Manual Tradicional (Apenas botões do condutor)</option>
                    </select>
                    <p className="text-xs text-slate-400">
                      Controla se o início e término de corridas dependem do condutor ou da ignição/deslocamento.
                    </p>
                  </div>

                  <div className="space-y-2">
                    <label className="text-sm font-medium text-slate-300">
                      Tolerância de Parada do Modo A (Minutos)
                    </label>
                    <select
                      name="tempo_tolerancia_desligado_minutos"
                      value={formData.tempo_tolerancia_desligado_minutos ?? 10}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setFormData({
                          ...formData,
                          tempo_tolerancia_desligado_minutos: val,
                          tolerancia_motor_desligado_minutos: val
                        });
                      }}
                      className="w-full bg-slate-800 border border-slate-700 rounded-lg p-2.5 text-white text-sm focus:outline-none focus:border-sky-500"
                    >
                      <option value={0}>0 minutos (Sem tolerância)</option>
                      <option value={5}>5 minutos (Paradas curtas / semáforo / abastecimento)</option>
                      <option value={10}>10 minutos (Padrão recomendado para fiscalização)</option>
                      <option value={15}>15 minutos (Serviços e protocolos externos)</option>
                      <option value={20}>20 minutos (Atendimentos operacionais)</option>
                      <option value={30}>30 minutos (Paradas operacionais longas)</option>
                      <option value={60}>60 minutos (Máxima tolerância do turno)</option>
                    </select>
                    <p className="text-xs text-slate-400">
                      Tempo máximo em que a viatura pode permanecer com motor desligado no Modo A antes do encerramento definitivo automático.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Seletores Dinâmicos de Cores */}
          <div className="bg-slate-900/60 p-6 rounded-2xl border border-slate-800 backdrop-blur-md space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <Sliders className="w-5 h-5 text-brand-primary" />
                <h2 className="text-base font-bold text-white">Paleta de Cores Dinâmica (Runtime CSS)</h2>
              </div>
              <span className="text-xs text-slate-400 font-mono">Tailwind Variables</span>
            </div>

            {/* Presets Rápidos */}
            <div>
              <span className="block text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">
                Paletas Executivas Rápidas
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {PRESET_PALETAS.map(p => (
                  <button
                    key={p.nome}
                    type="button"
                    onClick={() => aplicarPreset(p)}
                    className="flex items-center gap-2 p-2 bg-slate-950/80 hover:bg-slate-800 border border-slate-800 rounded-xl text-left transition-colors text-xs"
                  >
                    <div className="flex -space-x-1">
                      <span className="w-3.5 h-3.5 rounded-full border border-slate-900" style={{ backgroundColor: p.primaria }} />
                      <span className="w-3.5 h-3.5 rounded-full border border-slate-900" style={{ backgroundColor: p.secundaria }} />
                      <span className="w-3.5 h-3.5 rounded-full border border-slate-900" style={{ backgroundColor: p.destaque }} />
                    </div>
                    <span className="text-slate-300 font-medium truncate">{p.nome}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Inputs de Cor */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
              {/* Primária */}
              <div className="p-3.5 bg-slate-950/70 rounded-xl border border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-300">Cor Primária</span>
                  <div className="w-5 h-5 rounded-lg border border-white/20 shadow-sm" style={{ backgroundColor: corPrimaria }} />
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={corPrimaria}
                    onChange={e => setCorPrimaria(e.target.value)}
                    className="w-8 h-8 rounded-lg bg-transparent cursor-pointer border-0"
                  />
                  <input
                    type="text"
                    value={corPrimaria}
                    onChange={e => setCorPrimaria(e.target.value)}
                    className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded-lg text-xs font-mono text-white"
                  />
                </div>
                <span className="text-[10px] text-slate-500 block">Botões de ação e destaques principais</span>
              </div>

              {/* Secundária */}
              <div className="p-3.5 bg-slate-950/70 rounded-xl border border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-300">Cor Secundária</span>
                  <div className="w-5 h-5 rounded-lg border border-white/20 shadow-sm" style={{ backgroundColor: corSecundaria }} />
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={corSecundaria}
                    onChange={e => setCorSecundaria(e.target.value)}
                    className="w-8 h-8 rounded-lg bg-transparent cursor-pointer border-0"
                  />
                  <input
                    type="text"
                    value={corSecundaria}
                    onChange={e => setCorSecundaria(e.target.value)}
                    className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded-lg text-xs font-mono text-white"
                  />
                </div>
                <span className="text-[10px] text-slate-500 block">Gradientes e elementos de suporte</span>
              </div>

              {/* Destaque / Accent */}
              <div className="p-3.5 bg-slate-950/70 rounded-xl border border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-300">Cor de Destaque</span>
                  <div className="w-5 h-5 rounded-lg border border-white/20 shadow-sm" style={{ backgroundColor: corDestaque }} />
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={corDestaque}
                    onChange={e => setCorDestaque(e.target.value)}
                    className="w-8 h-8 rounded-lg bg-transparent cursor-pointer border-0"
                  />
                  <input
                    type="text"
                    value={corDestaque}
                    onChange={e => setCorDestaque(e.target.value)}
                    className="w-full px-2 py-1 bg-slate-900 border border-slate-700 rounded-lg text-xs font-mono text-white"
                  />
                </div>
                <span className="text-[10px] text-slate-500 block">Status online, ignição e métricas</span>
              </div>
            </div>
          </div>
        </div>

        {/* Painel Lateral: Preview em Tempo Real */}
        <div className="lg:col-span-5 space-y-6">
          <div className="bg-slate-900/60 p-6 rounded-2xl border border-slate-800 backdrop-blur-md space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <Layers className="w-5 h-5 text-sky-400" />
                <h2 className="text-base font-bold text-white">Visualização em Tempo Real</h2>
              </div>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                Live Preview
              </span>
            </div>

            {/* Simulação da Navbar */}
            <div className="p-4 bg-slate-950 rounded-xl border border-slate-800 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-800/80">
                <div className="flex items-center gap-2.5">
                  {logoUrl ? (
                    <img src={logoUrl} alt="Logo" className="w-7 h-7 rounded object-cover" />
                  ) : (
                    <div className="w-7 h-7 rounded bg-brand-primary flex items-center justify-center text-white text-xs font-black">
                      360
                    </div>
                  )}
                  <span className="font-bold text-white text-sm tracking-tight">
                    {nomeSistema || 'Frotas 360'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full" style={{ backgroundColor: corDestaque }} />
                  <span className="text-[11px] text-slate-400">CCO Ativo</span>
                </div>
              </div>

              {/* Botões e Badges com as cores selecionadas */}
              <div className="space-y-3">
                <div className="text-xs text-slate-400">Componentes com as cores aplicadas:</div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    style={{ backgroundColor: corPrimaria }}
                    className="px-3 py-1.5 text-xs font-semibold text-white rounded-lg shadow-sm"
                  >
                    Botão Primário
                  </button>
                  <button
                    type="button"
                    style={{ backgroundColor: corSecundaria }}
                    className="px-3 py-1.5 text-xs font-semibold text-white rounded-lg shadow-sm"
                  >
                    Ação Secundária
                  </button>
                  <span
                    style={{
                      backgroundColor: `${corDestaque}20`,
                      color: corDestaque,
                      borderColor: `${corDestaque}40`
                    }}
                    className="px-2.5 py-1 text-xs font-semibold rounded-lg border flex items-center gap-1"
                  >
                    <Check className="w-3 h-3" />
                    Status Ativo
                  </span>
                </div>

                {/* Card de Telemetria com cores simuladas */}
                <div className="p-3 bg-slate-900 rounded-xl border border-slate-800 space-y-2">
                  <div className="flex justify-between items-center text-xs">
                    <span className="font-bold text-white">Veículo FTX-9A82 (Volvo FH)</span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                      84 km/h
                    </span>
                  </div>
                  <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{ width: '75%', backgroundColor: corPrimaria }}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="text-xs text-slate-500 leading-relaxed">
              💡 As variáveis CSS <code className="text-sky-400">--color-primary</code>, <code className="text-indigo-400">--color-secondary</code> e <code className="text-emerald-400">--color-accent</code> são persistidas na tabela <code className="text-slate-300 font-mono">parametrizacao_sistema</code> do Cloudflare D1 e propagadas para todos os operadores da empresa.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

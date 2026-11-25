import React, { createContext, useContext, useEffect, useState } from 'react';
import { ParametrizacaoSistema } from '../types';
import { supabaseApi } from '../services/supabaseApi';
import { SEED_PARAMETRIZACAO } from '../data/seedData';

interface ThemeContextType {
  parametrizacao: ParametrizacaoSistema;
  carregando: boolean;
  salvarParametros: (novos: Partial<ParametrizacaoSistema>) => Promise<boolean>;
  resetarParametros: () => Promise<void>;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

// Utilitário para escurecer ou clarear tons hexadecimais para hovers
function adjustHexColor(hex?: string, percent: number = 0): string {
  try {
    if (!hex || typeof hex !== 'string') return '#3B82F6';
    let cleanHex = hex.replace('#', '');
    if (cleanHex.length === 3) {
      cleanHex = (cleanHex || '').split('').map(c => c + c).join('');
    }
    const num = parseInt(cleanHex, 16);
    if (isNaN(num)) return '#3B82F6';
    let r = (num >> 16) + Math.round((255 * percent) / 100);
    let g = ((num >> 8) & 0x00FF) + Math.round((255 * percent) / 100);
    let b = (num & 0x0000FF) + Math.round((255 * percent) / 100);

    r = Math.min(255, Math.max(0, r));
    g = Math.min(255, Math.max(0, g));
    b = Math.min(255, Math.max(0, b));

    return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
  } catch {
    return hex || '#3B82F6';
  }
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [parametrizacao, setParametrizacao] = useState<ParametrizacaoSistema>(SEED_PARAMETRIZACAO);
  const [carregando, setCarregando] = useState<boolean>(true);

  // Aplica variáveis no :root e altera meta tags
  const aplicarVariaveisCSS = (params: ParametrizacaoSistema) => {
    const root = document.documentElement;

    const primary = params.cor_primaria || '#0284c7';
    const secondary = params.cor_secundaria || '#4f46e5';
    const accent = params.cor_destaque || '#10b981';

    root.style.setProperty('--color-primary', primary);
    root.style.setProperty('--color-primary-hover', adjustHexColor(primary, -15));
    root.style.setProperty('--color-primary-light', adjustHexColor(primary, 25));

    root.style.setProperty('--color-secondary', secondary);
    root.style.setProperty('--color-secondary-hover', adjustHexColor(secondary, -15));

    root.style.setProperty('--color-accent', accent);
    root.style.setProperty('--color-accent-hover', adjustHexColor(accent, -15));

    // Atualiza o título da aba do navegador
    if (params.nome_sistema) {
      document.title = `${params.nome_sistema} | CCO & Telemetria 4G`;
      const titleTag = document.getElementById('dynamic-page-title');
      if (titleTag) titleTag.innerText = params.nome_sistema;
    }

    // Atualiza o Favicon dinamicamente
    if (params.favicon_url) {
      let link: HTMLLinkElement | null = document.querySelector("link[rel*='icon']");
      if (!link) {
        link = document.createElement('link');
        link.type = 'image/x-icon';
        link.rel = 'shortcut icon';
        document.getElementsByTagName('head')[0].appendChild(link);
      }
      link.href = params.favicon_url;
    }
  };

  useEffect(() => {
    async function carregarTema() {
      try {
        const dados = await supabaseApi.getParametrizacao();
        if (dados) {
          setParametrizacao(dados);
          aplicarVariaveisCSS(dados);
          if (typeof dados.modo_silencioso_ativo === 'boolean') {
            localStorage.setItem('frotas360_modo_silencioso', String(dados.modo_silencioso_ativo));
          }
        }
      } catch (err) {
        console.error('Erro ao carregar tema inicial:', err);
      } finally {
        setCarregando(false);
      }
    }
    carregarTema();
  }, []);

  const salvarParametros = async (novos: Partial<ParametrizacaoSistema>): Promise<boolean> => {
    try {
      const atualizado = await supabaseApi.salvarParametrizacao(novos);
      setParametrizacao(atualizado);
      aplicarVariaveisCSS(atualizado);
      if (typeof atualizado.modo_silencioso_ativo === 'boolean') {
        localStorage.setItem('frotas360_modo_silencioso', String(atualizado.modo_silencioso_ativo));
      }
      return true;
    } catch (err) {
      console.error('Erro ao salvar parametrização:', err);
      return false;
    }
  };

  const resetarParametros = async () => {
    const padrao = await supabaseApi.salvarParametrizacao(SEED_PARAMETRIZACAO);
    setParametrizacao(padrao);
    aplicarVariaveisCSS(padrao);
  };

  return (
    <ThemeContext.Provider value={{ parametrizacao, carregando, salvarParametros, resetarParametros }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = (): ThemeContextType => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme deve ser utilizado dentro de um ThemeProvider');
  }
  return context;
};

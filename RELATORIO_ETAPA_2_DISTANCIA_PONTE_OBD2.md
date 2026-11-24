# RELATÓRIO TÉCNICO — ETAPA 2: CÁLCULO NATIVO DE DISTÂNCIA/ODÔMETRO E PONTE OBD2

**Projeto:** Frotas-360 (Build-258 / VersionCode 258)  
**Data:** 24 de Novembro de 2026  
**Status da Etapa:** Concluída com Sucesso  
**Arquitetura:** Exclusivamente Supabase + SQLite local (Zero Cloudflare D1)  

---

## 1. OBJETIVO DA ETAPA 2
Resolver a lacuna onde os envios nativos de GPS em segundo plano (`TrackingForegroundService.java`) não calculavam nem acumulavam a distância percorrida (`distancia_percorrida_m` e `odometro_km`), além de conectar a telemetria do motor (RPM e status de ignição via ELM327 OBD2) do frontend React/TypeScript para o serviço nativo Android via `JavascriptInterface`.

---

## 2. MODIFICAÇÕES IMPLEMENTADAS

### A. Android Nativo — `MainActivity.java`
- Adicionado método exposto na ponte JS:
  - `@JavascriptInterface public void setTrackingContextWithOdometro(String veiculoId, String sessaoId, String tenantId, String supabaseUrl, String anonKey, double odometroBaseKm)`
  - Preservado `@JavascriptInterface public void updateObdTelemetry(int rpm, boolean ignicao)`.

### B. Android Nativo — `TrackingForegroundService.java`
- **Controle de Odômetro e Distância em Memória e SharedPreferences:**
  - Adicionadas preferências `PREF_ODOMETRO_BASE_KM` e `PREF_DISTANCIA_TOTAL_M`.
  - Sobrecarga de `configurarContextoRastreamento(...)` recebendo `odometroBaseKm`. Se a sessão for a mesma, a distância acumulada em segundo plano é preservada; se a sessão mudar, é reiniciada de forma limpa.
  - Sobrecarga e recuperação de estado em `onStartCommand` caso o serviço seja recriado pelo sistema operacional (`START_STICKY`).
- **Esquema SQLite Nativo (`gps_queue_nativa` em `frotas360_diag.db`):**
  - Tabela atualizada com colunas `distancia_percorrida_m REAL NOT NULL DEFAULT 0.0` e `odometro_km REAL NOT NULL DEFAULT 0.0`.
  - Migração suave automática via `ALTER TABLE ... ADD COLUMN` tolerante a tabelas já existentes.
- **Cálculo Cumulativo de Distância:**
  - Em `onLocationChanged`: cálculo de `deltaMetros` (distância incremental de 2m a 500m com filtro anti-drift) e `odometroCalculadoKm = Math.round((odometroBaseKm + (distanciaAcumuladaMetros / 1000.0)) * 100.0) / 100.0`.
- **Despacho HTTP Autônomo e Sincronização:**
  - `despacharPontoHttpNativo` envia `distancia_percorrida_m` e `odometro_km` para `public.historico_posicoes`.
  - Atualização do snapshot do veículo em `veiculos` incluindo `odometro_km` e `odometro_atual_km`.
  - Reprocessador de pendentes `processarFilaPendentesSqlite` / `enviarPontoSyncHttpNativo` atualizado para ler e enviar a distância e odômetro retidos durante áreas sem cobertura móvel.

### C. Frontend / TypeScript — `telemetriaService.ts`
- Atualizado `ativarWakeLock`:
  - Passa `odometroBaseKm` para `(window as any).NativeForegroundService.setTrackingContextWithOdometro`.

### D. Frontend / TypeScript — `PainelCondutorNativo.tsx`
- **Ponte OBD2 Contínua:**
  - No `obdBluetoothService.subscribe`, invoca em tempo real `(window as any).NativeForegroundService.updateObdTelemetry(rpm, ignicao)`.
- **Prevenção de Dupla Contagem:**
  - Em `descarregarFilaOffline()` / `drainNativeLocations()`, o odômetro exibido na tela é reconciliado utilizando a leitura de maior precisão trazida pelos pontos nativos (`p.odometro_km`), eliminando saltos ou duplicação de distância ao reabrir o aplicativo.

---

## 3. GARANTIAS DE PRESERVAÇÃO
- **Arquitetura:** Exclusivamente Supabase REST + SQLite local (zero chamadas ou dependências Cloudflare D1).
- **Foreground Service:** `START_STICKY`, `PARTIAL_WAKE_LOCK`, canal de notificação persistente e watchdog preservados.
- **Identificadores de Versão:** `APP_BUILD_ID = "build-258"`, `versionCode: 258`.
- **Bibliotecas Nativas:** 4 ABIs preservadas com `libsqlcipher.so` (~100 MB).

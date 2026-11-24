# RELATÓRIO TÉCNICO — ETAPA 3: CONTINUIDADE OBD2/BLUETOOTH E RETOMADA CONSISTENTE DA INTERFACE

**Projeto:** Frotas-360 (Build-258 / VersionCode 258)  
**Data:** 24 de Novembro de 2026  
**Status da Etapa:** Concluída com Sucesso  
**Arquitetura:** Exclusivamente Supabase + SQLite local (Zero Cloudflare D1)  

---

## 1. OBJETIVO DA ETAPA 3
Enfrentar a suspensão da coleta OBD2/Bluetooth e o congelamento dos timers do motor JavaScript quando a tela do celular Android apaga ou o aplicativo vai para segundo plano, garantindo que os velocímetros e indicadores do condutor reflitam os dados reais e consolidados assim que a tela for reaberta ou desbloqueada, sem duplicar pontos no Supabase nem provocar falsos encerramentos de turno.

---

## 2. DIAGNÓSTICO TÉCNICO DA AUDITORIA

1. **Comportamento do RFCOMM (`BluetoothSerial.java` / `BluetoothSerialService.java`):**
   - O socket RFCOMM do Bluetooth clássico SPP roda em threads nativas do Java (`ConnectedThread`), mantendo o enlace físico e os buffers ativos a nível de sistema operacional Android, sem ser desconectado automaticamente pela troca de tela.
   - O gargalo identificado ocorre na **camada WebView/JavaScript**: quando a tela é bloqueada ou o app minimizado, o motor Chromium/V8 do Android aplica economia de energia/throttling estrito aos timers (`setInterval`, `setTimeout`) do `obdBluetoothService.ts` e do `PainelCondutorNativo.tsx`.
   - Se o timer de pooling for pausado por mais de 25s, a camada de watchdog do frontend anteriormente interpretava o silêncio como motor desligado ou falha grave de enlace, correndo o risco de acionar encerramento indevido de turno.

2. **Mitigação e Solução Implementada:**
   - **No Android Nativo (`MainActivity.java`):** Configurado `WebSettings` com `setJavaScriptEnabled(true)`, `setDomStorageEnabled(true)` e exposto novo método nativo via ponte JS `@JavascriptInterface public String getTelemetrySnapshot()`.
   - **No Foreground Service (`TrackingForegroundService.java`):** O serviço nativo consolida e expõe em memória atômica e thread-safe o snapshot completo de telemetria atualizado em segundo plano (`ultimoRpm`, `ultimaIgnicao`, `ultimaVelocidadeKmh`, `odometro_km`, `distancia_m`, `latitude`, `longitude`, `timestamp`, `rastreando`).
   - **No Frontend (`obdBluetoothService.ts`):** 
     - Ampliada a tolerância de silêncio transitório de pacotes para 35 segundos (`isConnectedDevice`), cobrindo transições e retenções normais de semáforo com motor ligado.
     - Implementado o método `reidratarAposRetornoTela()`, que dispara checagem imediata do enlace Bluetooth e um ciclo de leitura forçado sem esperar o próximo tick do timer.
   - **No Painel do Condutor (`PainelCondutorNativo.tsx`):**
     - No evento `visibilitychange` (quando a tela volta a `visible`), consulta imediatamente o snapshot consolidado em `getTelemetrySnapshot()`, atualizando os velocímetros, hodômetros e RPM no exato milissegundo em que o usuário olha para a tela, antes mesmo do próximo fix de GPS ou frame de animação.

---

## 3. MODIFICAÇÕES APLICADAS NOS ARQUIVOS

| Arquivo | Modificação Principal |
| :--- | :--- |
| `android/.../MainActivity.java` | Adicionado `@JavascriptInterface public String getTelemetrySnapshot()` para fornecer dados consolidados em tempo real à UI. |
| `android/.../TrackingForegroundService.java` | Adicionadas variáveis atômicas de snapshot e método `obterSnapshotTelemetriaJson()`, rastreando velocidade, RPM, odômetro e coordenadas consolidadas. |
| `src/services/obdBluetoothService.ts` | Tolerância ampliada para 35s sem pacotes e inclusão do método `reidratarAposRetornoTela()`. |
| `src/pages/PainelCondutorNativo.tsx` | Reidratação imediata de velocímetro, odômetro e status ao retornar o foco/visibilidade da tela, sem duplicação de lote no Supabase. |

---

## 4. ROTEIRO DE TESTE EM APARELHO FÍSICO COM ELM327

1. Iniciar uma corrida no aplicativo com o leitor OBD2 pareado (RPM e velocidade visíveis na tela).
2. Bloquear a tela do celular por 1 a 2 minutos com o carro em deslocamento ou parado no semáforo com motor ligado.
3. Desbloquear a tela do aparelho:
   - Os mostradores analógicos e digitais devem reidratar instantaneamente com a velocidade/RPM capturados pelo serviço nativo.
   - O odômetro acumulado não deve sofrer recuo nem salto duplicado.
   - O gráfico do trajeto no mapa deve atualizar o traçado desenhado sem descontinuidades.
   - Nenhuma linha duplicada deve ser gerada na tabela `public.historico_posicoes` do Supabase.

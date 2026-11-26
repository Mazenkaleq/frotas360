# AUDITORIA TÉCNICA COMPLETA — FROTAS360
## Investigação do Rastreamento GPS, OBD2/ELM327, SQLite e Telemetria em Segundo Plano (Tela Apagada)

**Data da Auditoria:** 24 de Novembro de 2026  
**Versão Auditada:** Build-258 (`versionCode: 258`, `APP_BUILD_ID: "build-258"`)  
**Escopo:** Análise arquitetural, auditoria de código-fonte Android (Java), Capacitor/Cordova plugins, TypeScript/React, SQLite nativo, WebViews e persistência Supabase.

---

## A. RESUMO EXECUTIVO

A investigação identificou de forma inequívoca por que o Frotas 360 funciona perfeitamente com a tela ligada, mas apresenta falhas, silêncio nos indicadores da ECU e lacunas de telemetria ao minimizar o aplicativo ou bloquear/apagar a tela do celular.

### O Diagnóstico Central (A Causa-Raiz):
O sistema opera em uma **arquitetura híbrida desacoplada e assimétrica**:
1. **O GPS possui redundância nativa:** Existe um serviço nativo Android em Java (`TrackingForegroundService.java`) iniciado com `START_STICKY`, `PARTIAL_WAKE_LOCK` e canal em `HandlerThread` dedicado, capaz de coletar pontos GPS com a tela apagada e enviá-los diretamente via HTTP POST para o Supabase.
2. **O Bluetooth/ELM327 é 100% dependente do JavaScript/WebView:** A comunicação Bluetooth com o adaptador ELM327 (RPM, temperatura do motor, velocidade ECU, MAF, nível de combustível e tensão da bateria) é executada **exclusivamente dentro do motor JavaScript do navegador/WebView** (`src/services/obdBluetoothService.ts`), através de um loop de polling disparado por `setInterval(..., 450)` que utiliza o plugin Cordova `BluetoothSerial.java`.
3. **Suspensão pelo Android OS:** Quando a tela é apagada ou o aplicativo é minimizado, o Android coloca a `WebView` em estado de congelamento (*throttling/suspension* de timers JS). Com isso:
   - Os temporizadores `setInterval` e promises em segundo plano do `obdBluetoothService.ts` são **drasticamente desacelerados ou completamente congelados**.
   - As consultas aos PIDs (`010C`, `010D`, `0105`, `ATRV`, `0110`, `012F`) cessam ou ficam travadas aguardando callbacks do plugin serial que não retornam na WebView suspensa.
   - O cálculo contínuo de distância percorrida e consumo de combustível — que reside na camada React (`src/pages/PainelCondutorNativo.tsx`) — para de rodar em tempo real.
   - O serviço nativo Java (`TrackingForegroundService.java`) continua colhendo GPS, mas envia pacotes com `rpm: 0`, `ignicao: false` (ou congelados), pois a ponte que alimentaria o serviço Java (`MainActivity.updateObdTelemetry`) **nunca foi conectada** a partir do frontend TypeScript.
   - O SQLite onde o frontend grava os pontos (`frotas360_local_db`) para de receber registros enquanto a tela estiver apagada; apenas uma fila em memória RAM no Java (`filaPontos`) armazena os pontos GPS brutos até que a WebView seja reaberta e execute `drainNativeLocations()`.

---

## B. ARQUITETURA ATUAL

### 1. Diagrama de Fluxo e Componentes Reais

```
[ TELA LIGADA / APP ABERTO ]
  │
  ├──> React / WebView (PainelCondutorNativo.tsx)
  │      │
  │      ├──> obdBluetoothService.ts (Polling JS: setInterval 450ms)
  │      │      └──> BluetoothSerial.java (Plugin Cordova RFCOMM SPP)
  │      │             └──> Adaptador ELM327 (PIDs 010C, 010D, 0105, ATRV...)
  │      │
  │      ├──> WatchPosition (GPS via Capacitor / W3C Geolocation)
  │      │
  │      ├──> Cálculo de Distância (Haversine) & Consumo (MAF/km/L) no React State
  │      │
  │      ├──> Gravação SQLite (frotas360_local_db via CapacitorSQLite)
  │      └──> Batch REST para Supabase (historico_posicoes / veiculos)
  │
  └──> TrackingForegroundService.java (Nativo Android)
         ├──> LocationManager (GPS_PROVIDER / NETWORK_PROVIDER)
         ├──> PARTIAL_WAKE_LOCK (Mantém CPU do processador ativa)
         └──> HttpURLConnection direta para Supabase REST

-----------------------------------------------------------------------------------

[ TELA APAGADA / SEGUNDO PLANO ]
  │
  ├──> React / WebView (CONGELADA / SUSPENSA PELO ANDROID)
  │      ├── [CONGELADO] setInterval(450ms) de leitura OBD2
  │      ├── [CONGELADO] Leitura de PIDs da ECU (RPM = ?, Temp = ?, Combustível = ?)
  │      ├── [CONGELADO] Cálculo contínuo de km rodados e litros consumidos
  │      ├── [CONGELADO] Gravação em frotas360_local_db (CapacitorSQLite)
  │      └── [CONGELADO] Atualização dos velocímetros e gauges do painel
  │
  └──> TrackingForegroundService.java (ATIVO VIA WAKELOCK)
         ├── [FUNCIONANDO] Coleta contínua de GPS nativo (LocationListener)
         ├── [FUNCIONANDO] Gravação de batimentos no SQLite nativo (frotas360_diag.db)
         ├── [PARCIAL] Envio HTTP POST ao Supabase (historico_posicoes)
         │       └── Porém sem dados de OBD2 (RPM=0, odometro=null, distancia=null)
         └── [BUFFER RAM] Acumula até 2000 pontos JSON na memória para drenagem futura
```

---

## C. DIAGNÓSTICO POR COMPONENTE

### 1. GPS (Geolocalização)
* **Localização no Código:** `android/app/src/main/java/com/frotas360/app/TrackingForegroundService.java` e `src/pages/PainelCondutorNativo.tsx`.
* **Biblioteca/API Utilizada:** No nativo, utiliza o `android.location.LocationManager` padrão com `LocationRequest` (Android 12+ API 31+) e fallback para `requestLocationUpdates` convencional com `LocationManager.GPS_PROVIDER` e `NETWORK_PROVIDER`. Não utiliza a biblioteca Google Play Services `FusedLocationProviderClient` (evitando dependência externa de serviços Google).
* **Intervalo e Prioridade:**
  - `INTERVALO_GPS_MS = 1000L` (1 segundo).
  - `DISTANCIA_MIN_GPS_M = 0.0f` (entrega por tempo/frequência contínua).
  - Prioridade: `LocationRequest.QUALITY_HIGH_ACCURACY`.
  - Batching: `setMaxUpdateDelayMillis(0L)` (entrega imediata de cada coordenada sem atraso).
* **Comportamento em Tela Apagada:** O GPS nativo **continua recebendo coordenadas** pois o `TrackingForegroundService` possui `PARTIAL_WAKE_LOCK` ativo e registra os callbacks em uma `HandlerThread` dedicada (`gpsThread`).
* **Filtros e Limitações:**
  - Em tela apagada (`!telaLigada`), existe um filtro suave que descarta precisão horizontal > 55m se o último ponto foi recente (< 15s) ou saltos com velocidade calculada > 130 km/h com deslocamento > 50m.
  - O envio HTTP nativo (`despacharPontoHttpNativo`) dispara um `POST` direto para o Supabase (`/rest/v1/historico_posicoes`). Porém, esse ponto nativo **não calcula nem preenche** as colunas `odometro_km` e `distancia_percorrida_m` (ficam nulas no Supabase durante o período de tela apagada).

### 2. Bluetooth e ELM327
* **Localização no Código:** `src/services/obdBluetoothService.ts` e `android/capacitor-cordova-android-plugins/src/main/java/com/megster/cordova/BluetoothSerial.java`.
* **Identificação e Conexão:**
  - No Android nativo, usa Bluetooth Clássico via perfil RFCOMM SPP (Serial Port Profile, UUID padrão `00001101-0000-1000-8000-00805F9B34FB`).
  - Identifica adaptadores por nomes contendo `OBD`, `ELM`, `V-LINK` ou pareamento prévio (`frotas360_obd_paired_id`).
* **Consultas de PIDs e Comandos:**
  - O polling é executado em TypeScript no método `executarCicloLeitura()` (`src/services/obdBluetoothService.ts`, linha 1063), acionado por um `setInterval` de 450ms.
  - Sequência síncrona: `010C` (RPM), `ATRV` / `0142` (Bateria), `010D` (Velocidade), `0105` (Temperatura) alternado com `0110` (MAF), e periodicamente `012F` (Nível de Combustível).
* **Comportamento em Tela Apagada:**
  - **FALHA CRÍTICA:** Como o loop de leitura está inteiramente no JavaScript da WebView, quando o Android suspende a WebView ao apagar a tela, o `setInterval` é estrangulado. As requisições param de ser enviadas ou acumulam timeouts no canal serial.
  - O adaptador ELM327 fica ocioso e pode entrar em modo de baixo consumo (Low Power / Sleep), pois o `keepAliveLoop` do serviço TypeScript também depende de `setInterval(..., 2000)` da WebView.

### 3. Foreground Service (Serviço Nativo)
* **Localização no Código:** `android/app/src/main/java/com/frotas360/app/TrackingForegroundService.java` e `android/app/src/main/AndroidManifest.xml`.
* **Declaração e Ciclo de Vida:**
  - Declarado com `android:foregroundServiceType="location|connectedDevice"` (Android 14+ / API 34 compliant).
  - Notificação persistente no canal `Frotas360TrackingChannel` com prioridade `PRIORITY_LOW` e categoria `CATEGORY_SERVICE`.
  - Inicia com `startForeground()` imediato no `onCreate()` e retorna `START_STICKY` no `onStartCommand()`.
  - Gerencia `PowerManager.PARTIAL_WAKE_LOCK` com tag `Frotas360::ForegroundTrackingWakeLock` (não sofre Doze Mode profundo para CPU).
* **Limitação Descoberta:**
  - O `TrackingForegroundService` **não possui nenhum código Bluetooth em Java**. Ele cuida unicamente do GPS, do WakeLock e do banco SQLite de diagnóstico `frotas360_diag.db`.
  - Existe um segundo serviço declarado no Manifest chamado `FrotasForegroundService.java`, mas ele é apenas um serviço esqueleto legado (inicia notificação e adquire wakelock sem coletar nada).

### 4. Comunicação Frontend <-> Serviço Nativo (A Ponte Quebrada)
* **Localização no Código:** `android/app/src/main/java/com/frotas360/app/MainActivity.java` (classe `ForegroundServiceInterface`).
* **Métodos Expostos via JavascriptInterface:**
  - `startService()`, `stopService()`
  - `acquireWakeLock()`, `releaseWakeLock()`, `isWakeLockHeld()`
  - `drainNativeLocations()`
  - `getDiagnosticLogs(int limit)`
  - `setTrackingContext(...)`
  - `updateObdTelemetry(int rpm, boolean ignicao)`
* **A Evidência do Gargalo:**
  - O método `updateObdTelemetry(int rpm, boolean ignicao)` existe na interface nativa (`MainActivity.java`, linha 140) e repassa para `TrackingForegroundService.atualizarTelemetriaObd(rpm, ignicao)`.
  - **Contudo, pesquisando em todo o repositório (`src/`), NENHUM arquivo TypeScript ou React chama `NativeForegroundService.updateObdTelemetry(...)`!**
  - Consequência: Mesmo que o OBD2 estivesse lendo via JavaScript, os valores de RPM e ignição **nunca são enviados** para o `TrackingForegroundService.java`. Portanto, as variáveis nativas `ultimoRpm` e `ultimaIgnicao` permanecem estáticas (RPM = 0).

### 5. SQLite e Supabase
* **Bancos de Dados Locais Existentes:**
  1. `frotas360_diag.db` (Nativo Android / SQLiteDatabase Java):
     - Criado por `TrackingForegroundService.java` (linha 856).
     - Tabela `diagnostico_heartbeat`: armazena batimentos com status da tela (`tela_ligada`), estado de economia (`idle_mode`), `wakelock_ativo`, idade do último ponto GPS e falhas do watchdog.
  2. `frotas360_local_db` (Frontend / CapacitorSQLite via SQLCipher):
     - Criado por `src/services/sqliteStorageService.ts` (linha 5).
     - Tabelas: `telemetria_queue`, `sessoes_locais`, `pontos_trajeto`.
* **Fila de Sincronização e Risco de Perda:**
  - Com tela aberta, os pontos vão para o IndexedDB e para o `frotas360_local_db`.
  - Com tela apagada, o frontend não roda, logo **não há gravação local em `frotas360_local_db`**.
  - No nativo, os pontos GPS capturados são mantidos em uma fila de memória RAM `ConcurrentLinkedQueue<String> filaPontos` (capacidade de até 2000 pontos).
  - Se o processo do app for encerrado pelo sistema operacional por pressão de memória RAM enquanto a tela estiver apagada, esses pontos retidos na fila RAM não sincronizados podem ser perdidos antes da drenagem pelo frontend.

### 6. Distância Percorrida e Odômetro
* **Localização no Código:** `src/pages/PainelCondutorNativo.tsx` (linhas 1040 a 1130).
* **Cálculo da Distância:**
  - É calculado puramente via software no frontend usando a fórmula de Haversine (`calcularHaversineMetros`) entre o ponto GPS atual e o anterior, acumulando em `distanciaTotalRef.current`.
  - Não utiliza o hodômetro físico da ECU do veículo nem o sensor de velocidade da roda por hardware.
* **Comportamento em Tela Apagada:**
  - Como o cálculo reside no React (`PainelCondutorNativo.tsx`), a distância **não é incrementada em tempo real** enquanto a tela está apagada.
  - Ao reabrir o app, o método `descarregarFilaOffline()` chama `drainNativeLocations()` (linha 399), itera sobre os pontos que estavam acumulados na fila Java, recalcula o Haversine de cada salto e atualiza o odômetro de uma só vez. Durante o tempo em que o carro esteve rodando com tela apagada, os registros inseridos diretamente pelo Java no Supabase ficam com `odometro_km: null` e `distancia_percorrida_m: null`.

---

## D. EVIDÊNCIAS TÉCNICAS NO CÓDIGO-FONTE

### Evidência 1: Leitura de OBD2/ELM327 100% amarrada a `setInterval` na WebView
* **Arquivo:** `src/services/obdBluetoothService.ts`
* **Linhas:** 1042–1049
```typescript
this.pollInterval = setInterval(() => {
  if (!this.isConnected) {
    this.pararLoopLeitura();
    return;
  }
  this.executarCicloLeitura();
}, 450);
```
* **Problema:** O método `setInterval` é throttled/pausado pelo Chromium quando a `WebView` entra em segundo plano ou a tela do Android desliga (`isInteractive() == false`).

### Evidência 2: Ponte de Telemetria OBD2 nativa não é chamada pelo frontend
* **Arquivo Nativo:** `android/app/src/main/java/com/frotas360/app/MainActivity.java`
* **Linhas:** 140–146
```java
@JavascriptInterface
public void updateObdTelemetry(int rpm, boolean ignicao) {
    try {
        TrackingForegroundService.atualizarTelemetriaObd(rpm, ignicao);
    } catch (Exception e) {
        e.printStackTrace();
    }
}
```
* **Evidência no Frontend:** Busca global por `updateObdTelemetry` em todo o diretório `src/`: **0 ocorrências**.
* **Problema:** O frontend coleta os dados do ELM327 na WebView, mas nunca informa o serviço nativo Java. O `TrackingForegroundService` despacha pacotes ao Supabase com `ultimoRpm = 0`.

### Evidência 3: Ausência de Bluetooth no Foreground Service Nativo
* **Arquivo:** `android/app/src/main/java/com/frotas360/app/TrackingForegroundService.java`
* **Linhas:** 1–1010
* **Problema:** Não existe import de `android.bluetooth.BluetoothSocket`, nem thread de comunicação serial RFCOMM em Java. O serviço nativo é estritamente um rastreador GPS com cliente HTTP POST e banco SQLite de diagnóstico.

### Evidência 4: Odômetro e Distância nulos no envio nativo em segundo plano
* **Arquivo:** `android/app/src/main/java/com/frotas360/app/TrackingForegroundService.java`
* **Linhas:** 648–663
```java
JSONObject rowHist = new JSONObject();
rowHist.put("tenant_id", tenantIdAtivo);
rowHist.put("veiculo_id", veiculoIdAtivo);
rowHist.put("latitude", lat);
rowHist.put("longitude", lng);
rowHist.put("velocidade", velKmh);
rowHist.put("rpm", ultimoRpm);
rowHist.put("ignicao", ultimaIgnicao);
rowHist.put("precisao_gps", precisao);
rowHist.put("evento_tipo", "TRACKING_NATIVO_BACKGROUND");
// Falta: distancia_percorrida_m e odometro_km não existem neste payload!
```
* **Problema:** As posições enviadas pelo Java enquanto a tela está apagada entram no Supabase sem distância e sem odômetro acumulado.

### Evidência 5: Drenagem de pontos e recuperação de odômetro apenas no retorno à tela visível
* **Arquivo:** `src/pages/PainelCondutorNativo.tsx`
* **Linhas:** 397–416
```typescript
if (typeof window !== 'undefined' && (window as any).NativeForegroundService?.drainNativeLocations && sessaoAtiva && veiculoAtivo) {
  const pontosNativosStr = (window as any).NativeForegroundService.drainNativeLocations();
  // Apenas aqui, quando a tela acorda e o JS é executado, o loop itera sobre os pontos acumulados e recalcula o odometro!
}
```

---

## E. CAUSA PROVÁVEL DAS FALHAS

1. **Suspensão do JavaScript Core na WebView do Android:**
   A arquitetura atual confiou que manter um `PARTIAL_WAKE_LOCK` no Java manteria os temporizadores JavaScript rodando normalmente. No entanto, o `PowerManager.PARTIAL_WAKE_LOCK` mantém apenas o processador (CPU) ativo para tarefas nativas; **ele não impede o motor Blink/Chromium da WebView de congelar tarefas de renderização, DOM e loops `setInterval`** quando o lifecycle do Android notifica que a Activity saiu do primeiro plano.
2. **Desacoplamento entre Coleta de GPS e Coleta de OBD2:**
   O GPS foi implementado no serviço nativo Java, enquanto o Bluetooth/OBD2 permaneceu confinado à WebView. Como não há canal de comunicação bidirecional contínuo com a tela apagada, a telemetria do motor morre no momento em que a tela se apaga.
3. **Cálculo de Distância no Lugar Errado:**
   Calcular a distância percorrida no estado do React (`useState`/`useRef`) impossibilita que o backend e os relatórios recebam a quilometragem em tempo real se o aplicativo estiver operando com a tela apagada.

---

## F. CLASSIFICAÇÃO DOS PROBLEMAS

| Severidade | Componente | Problema Identificado |
| :--- | :--- | :--- |
| **CRÍTICO** | Bluetooth / ELM327 | O polling de PIDs do ELM327 roda exclusivamente em JavaScript (`setInterval`) na WebView e é congelado pelo Android ao apagar a tela. |
| **CRÍTICO** | Comunicação Nativa | O método `updateObdTelemetry` exposto no Java nunca é invocado pelo TypeScript, deixando o serviço nativo cego em relação a RPM e ignição. |
| **ALTO** | Odômetro e Distância | O cálculo da distância percorrida roda no React State; pontos enviados em segundo plano pelo Java ficam com odômetro e distância nulos no Supabase. |
| **ALTO** | Persistência Local | Não há gravação em SQLite local dos pontos de telemetria em segundo plano; os pontos ficam retidos apenas em buffer de memória RAM no Java (`ConcurrentLinkedQueue`). |
| **MÉDIO** | Dois Serviços Declarados | `FrotasForegroundService.java` e `TrackingForegroundService.java` coexistem no `AndroidManifest.xml`, gerando potencial confusão de lifecycle. |
| **BAIXO** | Indicadores Visuais | Ao reacender a tela, os velocímetros dependem do ciclo de reidratação do React para atualizar os ponteiros, podendo exibir valores defasados por alguns segundos. |

---

## G. O QUE JÁ FUNCIONA BEM (NÃO ALTERAR)

1. **Estrutura de Foreground Service com WakeLock:**
   `TrackingForegroundService.java` está bem configurado com `START_STICKY`, notificação persistente, tratamento de canais no Android 14+ e aquisição resiliente de `PARTIAL_WAKE_LOCK`.
2. **Captação Contínua de GPS Nativo:**
   A obtenção de coordenadas em segundo plano pelo `LocationManager` nativo em sua própria `HandlerThread` é sólida e imune à suspensão de interface.
3. **Filtro Suave de Precisão GPS:**
   O filtro de coordenadas ajustado para 55m e descarte de saltos anômalos (> 130 km/h) previne distorções sem perder curvas de ruas.
4. **Decodificação de PIDs do ELM327:**
   A lógica de decodificação hexadecimal (`processarRespostaELM`) em `obdBluetoothService.ts` suporta perfeitamente os protocolos CAN (ATSP6) e responde com precisão aos PIDs quando a tela está ligada.
5. **Relógio de Diagnóstico Nativo:**
   A gravação de batimentos no SQLite nativo (`frotas360_diag.db`) registra fielmente os estados de tela (`SCREEN_OFF`, `SCREEN_ON`, `DEVICE_IDLE_MODE_CHANGED`).

---

## H. O QUE ESTÁ INCOMPLETO OU INCORRETO

1. **A camada Bluetooth é cliente da WebView e não do Service:**
   Deveria existir um gerenciador Bluetooth operando no mesmo ciclo de vida do `TrackingForegroundService` nativo (ou via Web Worker nativo desacoplado da WebView).
2. **Ponte TypeScript -> Java Inexistente para Telemetria:**
   A função `updateObdTelemetry` na interface `NativeForegroundService` foi criada no Java, mas foi esquecida no TypeScript.
3. **Ausência de Odômetro no Envio Nativo:**
   O método `despacharPontoHttpNativo()` do Java envia apenas `latitude`, `longitude`, `velocidade`, `rpm`, `ignicao` e `precisao_gps`, omitindo odômetro e distância.

---

## I. PLANO DE CORREÇÃO RECOMENDADO

### Passo 1: Unificação da Leitura Bluetooth no Serviço Nativo (Solução Definitiva)
* **Objetivo:** Mover o loop de leitura RFCOMM do ELM327 para o `TrackingForegroundService.java` (ou serviço companheiro em Java).
* **Vantagem:** O Bluetooth operará na mesma thread de background do GPS, imune ao congelamento da WebView e com consumo mínimo de bateria.
* **Arquivos envolvidos:**
  - `android/app/src/main/java/com/frotas360/app/TrackingForegroundService.java`
  - `android/app/src/main/java/com/frotas360/app/MainActivity.java`
  - `src/services/obdBluetoothService.ts`

### Passo 2: Cálculo Nativo de Distância e Odômetro
* **Objetivo:** Adicionar o cálculo acumulativo de Haversine dentro de `TrackingForegroundService.java` a cada novo Fix de GPS recebido.
* **Vantagem:** Todo ponto gravado ou despachado ao Supabase (mesmo com tela apagada) já conterá o `odometro_km` e a `distancia_percorrida_m` preenchidos e exatos.
* **Arquivos envolvidos:**
  - `android/app/src/main/java/com/frotas360/app/TrackingForegroundService.java`

### Passo 3: Persistência Local Nativa no SQLite
* **Objetivo:** No método `onLocationChanged`, além de enfileirar em memória e tentar o HTTP POST, gravar o registro diretamente na tabela local do SQLite em Java (como já é feito para o `diagnostico_heartbeat`).
* **Vantagem:** Garante 100% de tolerância a quedas de energia, fechamento forçado ou zonas sem sinal de celular.

---

## J. TESTES DE VALIDAÇÃO E COMANDOS ADB

Para reproduzir e inspecionar o comportamento em aparelho físico conectado via USB com depuração ativada:

1. **Verificar se o Foreground Service está em execução contínua com tela apagada:**
```bash
adb shell dumpsys activity services com.frotas360.app
```
*Observe se `TrackingForegroundService` permanece no estado `isForeground=true` e com `app=ProcessRecord` ativo.*

2. **Verificar se o WakeLock de CPU está segurado:**
```bash
adb shell dumpsys power | grep -i "Frotas360"
```
*Deve listar o WakeLock `Frotas360::ForegroundTrackingWakeLock` retido.*

3. **Inspecionar a suspensão da WebView e execução de JavaScript:**
```bash
adb logcat -s Frotas360_TrackingService:D Frotas360_FixGPS:I Frotas360_Heartbeat:I Chromium:W *:S
```
*Com a tela apagada, você verá os logs `[Frotas360_FixGPS]` continuando a ser emitidos pelo Java, enquanto as mensagens `[OBD Loop]` do JavaScript cessam completamente.*

4. **Simular Doze Mode profundo no aparelho para testar resiliência:**
```bash
adb shell dumpsys deviceidle force-idle
```
*Verifique se o GPS continua pontuando no Supabase.*

---

**Auditoria concluída com base exclusivamente nas evidências do código-fonte inspecionado.**

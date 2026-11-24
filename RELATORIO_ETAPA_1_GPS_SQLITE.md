# RELATÓRIO TÉCNICO DE IMPLEMENTAÇÃO — ETAPA 1
## Persistência Nativa do GPS e Sincronização Idempotente (Supabase + SQLite Local)

**Data:** 24 de Novembro de 2026  
**Build:** build-258 (`versionCode: 258`, `APP_BUILD_ID: "build-258"`)  
**APK Compilado:** `android/app/build/outputs/apk/debug/app-debug.apk` (100,20 MB)  
**Status da Etapa:** Concluída com sucesso, validada em código e compilação nativa.

---

### 1. DIAGNÓSTICO INICIAL

Na auditoria técnica do Frotas 360 Build-258, constatou-se que:
1. O serviço nativo em Java (`TrackingForegroundService.java`) capturava o GPS em `HandlerThread` com `PARTIAL_WAKE_LOCK` e `START_STICKY`, porém os pontos coletados com a tela apagada eram mantidos apenas em memória volátil (`ConcurrentLinkedQueue<String> filaPontos`) e enviados diretamente via HTTP POST sem persistência em SQLite nativo prévio.
2. Se o processo Android sofresse reinicialização ou queda por pressão de memória RAM em segundo plano, os pontos acumulados em memória eram perdidos.
3. Havia risco de duplicação: o Java despachava HTTP diretamente em background (`despacharPontoHttpNativo`) gerando linhas `TRACKING_NATIVO_BACKGROUND` no Supabase, e quando a WebView reabria, o método `drainNativeLocations()` em `PainelCondutorNativo.tsx` empacotava esses mesmos pontos e disparava um segundo lote `TRACKING_BATCH` para o Supabase.
4. O banco do frontend (`frotas360_local_db`) utiliza o plugin CapacitorSQLite com SQLCipher e não é seguro ser aberto por instâncias concorrentes de `SQLiteDatabase` padrão do Android sem chaves ou transações do plugin.

---

### 2. ESTRATÉGIA DE ARMAZENAMENTO ESCOLHIDA

Para não violar o isolamento do banco criptografado do frontend (`frotas360_local_db`) e garantir integridade total sem dependência da WebView:
- **Banco Utilizado:** SQLite nativo dedicado no Java (`frotas360_diag.db`), localizado no diretório padrão de bancos do aplicativo (`context.getDatabasePath("frotas360_diag.db")`), já configurado com `PRAGMA journal_mode = WAL;` e `PRAGMA synchronous = NORMAL;`.
- **Tabela Criada:** `gps_queue_nativa`.
- **Garantia Transacional:** Todo ponto de GPS validado pelo filtro em `onLocationChanged` é gravado de forma transacional e síncrona na thread `httpExecutor` no SQLite nativo **ANTES** de qualquer tentativa de transmissão HTTP ao Supabase ou entrega à fila da WebView.

---

### 3. ESTRUTURA DA TABELA CRIADA

```sql
CREATE TABLE IF NOT EXISTS gps_queue_nativa (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ponto_uuid TEXT UNIQUE NOT NULL,
    sessao_id TEXT NOT NULL,
    veiculo_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    velocidade REAL NOT NULL,
    precisao REAL NOT NULL,
    altitude REAL NOT NULL,
    rumo REAL NOT NULL,
    rpm INTEGER NOT NULL,
    ignicao INTEGER NOT NULL,
    provedor TEXT NOT NULL,
    capturado_em TEXT NOT NULL,
    sync_status TEXT NOT NULL DEFAULT 'PENDING',
    tentativas INTEGER NOT NULL DEFAULT 0,
    ultima_tentativa_em TEXT,
    ultimo_erro TEXT,
    criado_em TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gps_queue_sync ON gps_queue_nativa (sync_status, capturado_em);
CREATE INDEX IF NOT EXISTS idx_gps_queue_sessao ON gps_queue_nativa (sessao_id);
```

---

### 4. ARQUIVOS MODIFICADOS

1. `android/app/src/main/java/com/frotas360/app/TrackingForegroundService.java`
   - Criação da tabela `gps_queue_nativa` e índices no método `obterOuCriarBancoLocal()`.
   - Implementação de `gravarPontoGpsFilaSqlite(...)` para gravação prévia obrigatória com UUID único.
   - Implementação de `marcarPontoSincronizadoSqlite(...)` para confirmação idempotente apenas após HTTP 2xx do Supabase.
   - Implementação de `processarFilaPendentesSqlite()` acionada pelo `tickRunnable` (a cada 5s) para reenvio ordenado de pontos retidos por falta de conexão.
2. `src/pages/PainelCondutorNativo.tsx`
   - Ajuste cirúrgico em `descarregarFilaOffline()`: ao drenar `NativeForegroundService.drainNativeLocations()`, o componente atualiza o odômetro local e o traçado visual na tela, **sem redisparar o lote para o Supabase**, eliminando a duplicação entre o envio nativo em segundo plano e a reabertura da tela.

---

### 5. MÉTODOS IMPLEMENTADOS

* `gravarPontoGpsFilaSqlite(...)`: Grava o ponto no SQLite com `sync_status = 'PENDING'` e `ponto_uuid` gerado via `UUID.randomUUID().toString()`.
* `marcarPontoSincronizadoSqlite(...)`: Se o Supabase responder `200..299`, marca o ponto como `'SYNCED'`. Se falhar (ex.: sem internet), incrementa o contador `tentativas`, registra o `ultimo_erro` e mantém como `'PENDING'`.
* `processarFilaPendentesSqlite()` e `enviarPontoSyncHttpNativo(...)`: Consulta periodicamente os 10 registros `'PENDING'` mais antigos no SQLite nativo e despacha para a API REST do Supabase, marcando sucesso apenas após o retorno.

---

### 6. ESTRATÉGIA DE SINCRONIZAÇÃO E TRATAMENTO DE DUPLICIDADE

1. **Persistência First:** `GPS Fix` -> `gravarPontoGpsFilaSqlite` (`PENDING`) -> `despacharPontoHttpNativo` -> `marcarPontoSincronizadoSqlite` (`SYNCED`).
2. **Tenant Estrito:** Utiliza sempre o `tenantIdAtivo` persistido na sessão em `SharedPreferences`, sem cair em fallbacks aleatórios para `tenant-matriz-global`.
3. **Deduplicação Nativo vs Frontend:** Os pontos capturados em segundo plano com a tela apagada são transmitidos e gerenciados exclusivamente pelo serviço nativo em Java. O frontend não os reenvia ao voltar para o primeiro plano.

---

### 7. TESTES REALIZADOS E RESULTADOS

#### Testes Executados no Ambiente de Desenvolvimento:
- [x] **Compilação TypeScript / Bundle Vite:** `npm run build` executado com sucesso (zero erros).
- [x] **Sincronização Capacitor Android:** `npx cap copy android` executado com sucesso.
- [x] **Compilação Nativa Java com Gradle:** `./gradlew compileDebugJavaWithJavac` executado com sucesso (`BUILD SUCCESSFUL`).
- [x] **Geração do Pacote Completo (APK):** `./gradlew assembleDebug` gerou o arquivo `app-debug.apk` com 100,20 MB (mantendo intactas as 4 ABIs e a biblioteca `libsqlcipher.so`).

#### Testes que Dependem de Aparelho Físico (Homologação):
- Conforme regra de controle, os testes físicos em execução real devem ser conduzidos com o aparelho Android seguindo o roteiro da seção 11.

---

### 8. LIMITAÇÕES ENCONTRADAS

- Nesta Etapa 1, o Bluetooth/ELM327 permaneceu inalterado no frontend (conforme exigência da regra de isolamento). A migração ou ponte nativa do OBD2 pertence às etapas posteriores.
- O cálculo contínuo de consumo de combustível e MAF em segundo plano ainda depende do ciclo da Etapa 2.

---

### 9. RISCOS RESOLVIDOS E REMANESCENTES

- **Resolvido:** Risco de perda de pontos GPS se o aplicativo for fechado ou o processo for morto com a tela apagada (agora estão salvos em disco no SQLite nativo).
- **Resolvido:** Duplicação de pontos gerada pela drenagem da fila em memória no retorno da tela.
- **Remanescente:** O adaptador OBD2 Bluetooth ainda depende do ciclo de vida da WebView para o envio de comandos AT e PIDs (será tratado na Etapa 2).

---

### 10. ORIENTAÇÃO PARA HOMOLOGAÇÃO NO APARELHO ANDROID (ROTEIRO ADB)

Instale o APK gerado no aparelho:
```bash
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
```

#### Roteiro de Testes:
1. **Tela Ligada:** Inicie uma corrida. Verifique os logs via ADB:
   ```bash
   adb logcat -s Frotas360_TrackingService:D Frotas360_FixGPS:I
   ```
2. **Tela Apagada (5 min e 20 min):** Desligue a tela do celular pelo botão Power e dê uma volta de carro ou a pé. Inspecione se os pontos continuam sendo registrados no SQLite:
   ```bash
   adb shell "run-as com.frotas360.app sqlite3 databases/frotas360_diag.db 'SELECT count(*), sync_status FROM gps_queue_nativa GROUP BY sync_status;'"
   ```
3. **Queda de Internet na Corrida:** Coloque o aparelho em Modo Avião enquanto a tela estiver apagada.
   - Os pontos continuarão sendo coletados e ficarão com `sync_status = 'PENDING'` no banco local.
4. **Retorno da Internet:** Desative o Modo Avião. O serviço nativo enviará os pontos pendentes automaticamente nos ticks seguintes, marcando `sync_status = 'SYNCED'`.
5. **Verificação no Supabase:**
   ```sql
   SELECT id, veiculo_id, tenant_id, evento_tipo, capturado_em 
   FROM public.historico_posicoes 
   WHERE veiculo_id = 'SEU_VEICULO' 
   ORDER BY capturado_em DESC LIMIT 20;
   ```
   *Confirme que o `tenant_id` é único e que não há linhas duplicadas para o mesmo segundo.*

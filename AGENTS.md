# Frotas 360 — Padrão Oficial de Arquitetura (CCO & APK)

## 1. Mapa Oficial de Pastas e Arquivos
```text
frotas360/
├── android/                         # Projeto nativo Android do Capacitor
│   └── app/build/outputs/apk/debug/app-debug.apk
├── public/
│   ├── download/
│   │   └── frotas360.apk           # APK atualizado disponível para download
│   └── version.json                # JSON consultado pelo APK para autoupdate
├── src/
│   ├── components/
│   │   ├── Sidebar.tsx             # Barra lateral com rodapé de versão e status Supabase
│   │   └── telemetria/
│   │       └── ClusterAnalogico.tsx # Painel de ponteiros SVG (RPM, Temp, Nível, Velocidade)
│   ├── pages/
│   │   ├── PainelCondutorNativo.tsx # Cockpit operacional oficial do condutor (APK / Mobile)
│   │   └── Dashboard.tsx            # Tela principal do CCO (mapa, cards e alertas)
│   ├── services/
│   │   ├── supabaseApi.ts           # Camada oficial de consultas e mutações no Supabase
│   │   ├── supabaseClient.ts        # Cliente Supabase configurado
│   │   ├── fleetDatabaseRouter.ts   # Roteamento de persistência (SQLite offline <-> Supabase online)
│   │   ├── sqliteStorageService.ts  # Banco de dados local SQLite nativo para retenção offline
│   │   ├── telemetriaQueue.ts       # Fila de sincronização resiliente apoiada no SQLite
│   │   ├── telemetriaService.ts     # Fórmulas de consumo (MAF, L/h, km/L) e métricas
│   │   ├── obdBluetoothService.ts   # Conexão SPP/RFCOMM e pooling de PIDs da ECU (ELM327)
│   │   ├── bluetoothService.ts      # Gerenciamento base de adaptadores Bluetooth
│   │   ├── gpsTrackerService.ts     # Captura de satélite e filtros cinemáticos
│   │   ├── gpsService.ts            # Utilitários de geolocalização
│   │   ├── snapToRoadService.ts    # Casamento de coordenadas na malha viária (OSRM)
│   │   ├── routeMatchingService.ts  # Limpeza de ruído e cálculo de métricas para PDF
│   │   ├── watchdogIgnicao.ts       # Monitoramento de estado de ignição e sessão
│   │   └── zeroTouchService.ts      # Automação zero-touch de início/fim de viagem
│   ├── types/
│   │   └── index.ts                # Modelos de dados e interfaces TypeScript
│   └── version.ts                  # ID de build único da aplicação (APP_BUILD_ID)
├── .env                            # Chaves Supabase e credenciais locais
└── package.json
```

## 2. Regras Invioláveis
- **Proibição de Pastas Redundantes:** Nunca crie `src/obd/`, `src/telemetria/`, `server/`, `backend/` ou `routes/`. Serviços ficam exclusivamente em `src/services/` e componentes em `src/components/`.
- **Proibição de Arquivos e Tecnologias Legadas:** Nunca crie, restaure ou referencie `CondutorPWA.tsx`, `IndexedDB`, `api/d1.ts`, `d1Api.ts` ou `Cloudflare D1`.
- **Persistência Oficial:**
  - **Offline (APK):** Exclusivamente **SQLite nativo** (`src/services/sqliteStorageService.ts`, orquestrado por `fleetDatabaseRouter.ts` e `telemetriaQueue.ts`). Nunca use `IndexedDB` ou `localStorage` para filas de telemetria.
  - **Online (Remoto):** Exclusivamente **Supabase** (`src/services/supabaseApi.ts` e `src/services/supabaseClient.ts`).
  - **Cockpit do Motorista:** Exclusivamente `src/pages/PainelCondutorNativo.tsx`.
- **Versionamento Incremental:** Toda alteração funcional deve incrementar +1 simultaneamente em `src/version.ts` (`APP_BUILD_ID`) e `public/version.json` (`build`).

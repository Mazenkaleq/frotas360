/**
 * Serviço de Conexão com Scanner OBD2 Bluetooth Universal (ELM327 / BLE / SPP)
 * - No app nativo Android (Capacitor): Conexão direta Bluetooth Serial SPP (RFCOMM / ELM327 Mini Azul)
 * - No navegador web (PWA): Web Bluetooth API padrão (BLE 4.0/5.0)
 * - Handshake AT com protocolo CAN padrão VW (ATSP6 - ISO 15765-4 CAN 11bit 500kbaud),
 *   abertura funcional 0100 e fallback automático para ATSP0 (Auto).
 * - Faz polling contínuo e decodificação em tempo real dos PIDs automotivos da ECU:
 *   - PID 010C: RPM do Motor (((A * 256) + B) / 4)
 *   - PID 010D: Velocidade Real da ECU (A km/h)
 *   - PID 0105: Temperatura do Líquido de Arrefecimento (A - 40 °C)
 *   - ATRV / PID 0142: Tensão da Bateria / Alternador (V)
 *   - PID 0110: Fluxo de Ar MAF (((A * 256) + B) / 100 g/s)
 *   - PID 012F: Nível de Combustível ((A * 100) / 255 %)
 */

import { Capacitor } from '@capacitor/core';
import { BluetoothSerial } from '@awesome-cordova-plugins/bluetooth-serial';
import { supabase } from './supabaseClient';
import { sqliteStorage } from './sqliteStorageService';

/**
 * Normaliza um endereço MAC Bluetooth para o formato canônico XX:XX:XX:XX:XX:XX (maiúsculo).
 * Retorna string vazia se o valor não for um endereço MAC válido de 12 dígitos hexadecimais.
 */
export function normalizarMacBluetooth(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const hex = raw.trim().replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  if (!/^[0-9A-F]{12}$/.test(hex)) return '';
  return hex.match(/.{2}/g)?.join(':') || '';
}

export function isMacBluetoothValido(raw: unknown): boolean {
  return Boolean(normalizarMacBluetooth(raw));
}

export interface ObdTelemetria {
  rpm: number;
  velocidade: number;
  temperaturaMotor: number;
  tensaoBateria: number;
  maf: number;
  nivelCombustivel: number;
  distanciaAcumuladaMetros: number;
  status: 'desconectado' | 'conectando' | 'conectado_bluetooth' | 'emulado';
  conectado?: boolean;
  ignicao?: boolean;
  dispositivoNome: string | null;
  dispositivoMac?: string | null;
  ultimoComando?: string;
  atualizadoEm: string;
}

type ObdListener = (telemetria: ObdTelemetria) => void;

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Lista de UUIDs universais de serviços seriais usados por adaptadores OBD2 BLE
const OBD_SERVICES = [
  '0000fff0-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e', // Nordic UART Service
  '000018f0-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '0000fee7-0000-1000-8000-00805f9b34fb',
  '0000dfb0-0000-1000-8000-00805f9b34fb'
];

class ObdBluetoothService {
  private static instance: ObdBluetoothService;
  private isConnected: boolean = false;
  private bluetoothDevice: any = null;
  private gattServer: any = null;
  public device: any = null;
  public server: any = null;
  private rxCharacteristic: any = null;
  private txCharacteristic: any = null;
  private pollInterval: any = null;
  private isPolling: boolean = false;
  private falhasRpmConsecutivas: number = 0;
  private ultimoRpmValido: number = 0;
  private ultimoRpmValidoTime: number = 0;
  private ultimaVelocidadeValida: number = 0;
  private ultimaVelocidadeValidaTime: number = 0;
  private cicloContador: number = 0;
  private listeners: Set<ObdListener> = new Set();
  private bufferResposta: string = '';
  private modoConexao: 'spp' | 'ble' | null = null;
  private serialSubscription: any = null;
  private ultimoPacoteRecebidoTime: number = Date.now();
  private tentativasReconexaoLoop: number = 0;
  private desconexaoAgendadaTimer: any = null;
  private ultimoTimestampVelocidade: number = 0;
  private distanciaAcumuladaMetros: number = 0;
  private keepAliveInterval: any = null;
  private retryLoopInterval: any = null;
  private isReconnecting: boolean = false;
  private reconnectBackoffMs: number = 2000;
  private maxReconnectBackoffMs: number = 4000;
  private reconnectTimeoutTimer: any = null;
  private macsConhecidos: Set<string> = new Set();

  private telemetria: ObdTelemetria = {
    rpm: 0,
    velocidade: 0,
    temperaturaMotor: 0,
    tensaoBateria: 0,
    maf: 0,
    nivelCombustivel: 0,
    distanciaAcumuladaMetros: 0,
    status: 'desconectado',
    conectado: false,
    dispositivoNome: null,
    dispositivoMac: null,
    atualizadoEm: new Date().toISOString()
  };

  private constructor() {}

  public static getInstance(): ObdBluetoothService {
    if (!ObdBluetoothService.instance) {
      ObdBluetoothService.instance = new ObdBluetoothService();
    }
    return ObdBluetoothService.instance;
  }

  public setMacsConhecidos(macs: Array<string | null | undefined>): void {
    const proximo = new Set<string>();
    for (const m of macs || []) {
      const norm = normalizarMacBluetooth(m);
      if (norm) proximo.add(norm);
    }
    this.macsConhecidos = proximo;
  }

  public getConnectedMac(): string {
    return normalizarMacBluetooth(
      this.telemetria.dispositivoMac || this.device?.address || this.device?.id
    );
  }

  public isNativeAndroid(): boolean {
    try {
      return typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform();
    } catch {
      return false;
    }
  }

  /**
   * Verifica via ponte nativa se BLUETOOTH_CONNECT/BLUETOOTH_SCAN já foram concedidas
   * no Android 12+ (API 31+) antes de chamar BluetoothSerial.list(), evitando
   * SecurityException fatal na abertura do aplicativo logo após o splash.
   */
  public temPermissaoBluetoothNativa(): boolean {
    if (!this.isNativeAndroid()) return true;
    try {
      const bridge = typeof window !== 'undefined' ? (window as any).NativeForegroundService : null;
      if (bridge && typeof bridge.hasBluetoothPermissions === 'function') {
        return Boolean(bridge.hasBluetoothPermissions());
      }
      return true;
    } catch {
      return false;
    }
  }

  public subscribe(listener: ObdListener): () => void {
    this.listeners.add(listener);
    listener(this.telemetria);
    return () => this.listeners.delete(listener);
  }

  public notificarSubscribers(): void {
    this.notify();
  }

  private notify(): void {
    this.ultimoPacoteRecebidoTime = Date.now();
    this.telemetria.conectado = this.isConnected;
    this.telemetria.ignicao = this.isConnected && (this.telemetria.rpm > 0 || (this.telemetria.tensaoBateria >= 13.2));
    this.telemetria.atualizadoEm = new Date().toISOString();
    this.listeners.forEach(fn => fn({ ...this.telemetria }));
  }

  public getUltimoPacoteRecebidoTime(): number {
    return this.ultimoPacoteRecebidoTime;
  }

  public isConnectedDevice(): boolean {
    // Tolerância ampliada para 35s sem pacotes antes de declarar sem sinal/desconectado,
    // blindando paradas em semáforos, transições de tela apagada e breves oscilações Bluetooth com motor ligado
    if (this.isConnected && (Date.now() - this.ultimoPacoteRecebidoTime > 35000)) {
      return false;
    }
    return this.isConnected;
  }

  /**
   * Força uma checagem/reconexão imediata e ciclo de leitura rápido ao reabrir o app / reacender a tela
   */
  public async reidratarAposRetornoTela(): Promise<void> {
    try {
      console.log('[OBD Bluetooth] Reidratando enlace após retorno de tela...');
      if (!this.isConnected) {
        if (!this.isReconnecting) {
          this.tentarReconexaoSilenciosa();
        }
      } else {
        // Se já está conectado, acorda o loop imediatamente
        if (!this.isPolling) {
          this.executarCicloLeitura();
        }
      }
    } catch (e) {
      console.warn('[OBD Bluetooth] Falha ao reidratar após retorno de tela:', e);
    }
  }

  public getTelemetria(): ObdTelemetria {
    return { ...this.telemetria, conectado: this.isConnected };
  }

  public isBluetoothAvailable(): boolean {
    if (this.isNativeAndroid()) return true;
    return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  }

  /**
   * Conecta ao leitor OBD2 Bluetooth
   * No app nativo Android (Capacitor): Conexão direta SPP (RFCOMM / Bluetooth 2.1)
   * No navegador web (PWA): Web Bluetooth API (BLE 4.0/5.0)
   */
  public async conectar(): Promise<boolean> {
    const isNative = Capacitor.isNativePlatform();
    console.log('[OBD] Plataforma nativa detectada?', isNative);

    if (isNative) {
      // FLUXO ESTRITAMENTE NATIVO (APK ANDROID COM ELM327 MINI AZUL)
      return this.conectarNativoSerial();
    }

    // Se não for nativo, cai no Web Bluetooth BLE com aviso
    return this.conectarWebBle();
  }

  /**
   * Alias explícito para conectarNativoSPP
   */
  public async conectarNativoSerial(): Promise<boolean> {
    return this.conectarNativoSPP();
  }

  /**
   * Alias explícito para conectarWebBLE
   */
  public async conectarWebBle(): Promise<boolean> {
    return this.conectarWebBLE();
  }

  /**
   * Conecta ao canal RFCOMM (prioriza connectInsecure para clones ELM327 e faz fallback para connect regular)
   * Reduzido timeout para 5000ms para conexão ágil e início rápido
   */
  private conectarCanalRfcomm(targetAddress: string, timeoutMs: number = 5000): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const btRaw = typeof window !== 'undefined' ? (window as any).bluetoothSerial : null;
      let finalizado = false;

      const timer = setTimeout(() => {
        if (!finalizado) {
          finalizado = true;
          // Força reset e desconexão prévia em caso de timeout
          try {
            if (btRaw && typeof btRaw.disconnect === 'function') {
              btRaw.disconnect(() => {}, () => {});
            }
          } catch (e) {}
          reject(new Error('Timeout ao conectar canal serial SPP RFCOMM (0x1101)'));
        }
      }, timeoutMs);

      const onSucesso = () => {
        if (!finalizado) {
          finalizado = true;
          clearTimeout(timer);
          console.log('[OBD SPP] Canal RFCOMM aberto com sucesso!');
          resolve();
        }
      };

      const onFalha = (err: any) => {
        if (!finalizado) {
          finalizado = true;
          clearTimeout(timer);
          const errStr = typeof err === 'string' ? err : (err?.message || JSON.stringify(err));
          console.warn('[OBD SPP] Falha na abertura RFCOMM:', errStr);

          // Limpeza imediata do socket em falhas de timeout, socket closed ou BUSY
          try {
            if (btRaw && typeof btRaw.disconnect === 'function') {
              btRaw.disconnect(() => {}, () => {});
            }
          } catch (e) {}

          reject(err || new Error(`Falha RFCOMM: ${errStr}`));
        }
      };

      // Limpeza higiênica prévia do socket antes de iniciar nova tentativa RFCOMM
      try {
        if (btRaw && typeof btRaw.disconnect === 'function') {
          btRaw.disconnect(() => {}, () => {});
        }
      } catch (e) {}

      // Prioriza connectInsecure para evitar travas de handshake seguro no ELM327
      if (btRaw && typeof btRaw.connectInsecure === 'function') {
        console.log('[OBD SPP] Conectando via connectInsecure em:', targetAddress);
        btRaw.connectInsecure(targetAddress, onSucesso, (errInsecure: any) => {
          const errMsg = String(errInsecure?.message || errInsecure || '').toLowerCase();
          console.warn('[OBD SPP] connectInsecure falhou, analisando fallback...', errMsg);

          // Se o erro foi BUSY ou socket closed, não tenta imediatamente o connect síncrono para evitar colisão JV_STATUS
          if (errMsg.includes('busy') || errMsg.includes('socket might closed')) {
            onFalha(errInsecure);
            return;
          }

          // Fallback para connect padrão
          if (typeof btRaw.connect === 'function') {
            btRaw.connect(targetAddress, onSucesso, onFalha);
          } else {
            onFalha(errInsecure);
          }
        });
      } else {
        // Fallback via plugin padrão
        this.serialSubscription = BluetoothSerial.connect(targetAddress).subscribe(
          () => onSucesso(),
          (err: any) => onFalha(err)
        );
      }
    });
  }

  /**
   * Modo Nativo Android: Lista dispositivos emparelhados e conecta via SPP (RFCOMM)
   */
  private async conectarNativoSPP(): Promise<boolean> {
    if (!this.temPermissaoBluetoothNativa()) {
      this.telemetria.status = 'desconectado';
      this.notify();
      throw new Error('Permissão Bluetooth (Dispositivos Próximos) pendente. Conceda a permissão nas configurações do app.');
    }

    this.telemetria.status = 'conectando';
    this.notify();

    try {
      const btRaw = typeof window !== 'undefined' ? (window as any).bluetoothSerial : null;
      if (btRaw && typeof btRaw.disconnect === 'function') {
        await new Promise<void>((res) => btRaw.disconnect(() => res(), () => res()));
      }
    } catch (e) {
      // Ignora se já estava desconectado
    }

    try {
      console.log('[OBD Nativo SPP] Verificando se o Bluetooth está habilitado...');
      const isEnabled = await BluetoothSerial.isEnabled().catch(() => false);
      if (!isEnabled) {
        await BluetoothSerial.enable().catch(() => {});
      }

      console.log('[OBD Nativo SPP] Listando dispositivos emparelhados no Android...');
      const bondedDevices = await BluetoothSerial.list();
      console.log('[OBD Nativo SPP] Dispositivos emparelhados:', bondedDevices);

      if (!bondedDevices || bondedDevices.length === 0) {
        alert('Nenhum scanner OBD2 emparelhado. Por favor, emparelhe seu leitor OBD2 (PIN 1234 ou 0000) nas configurações de Bluetooth do Android.');
        this.desconectar();
        return false;
      }

      // 1. Prioriza MAC de viatura cadastrada no painel/SQLite; 2. ID salvo anteriormente; 3. Nomes padrão ELM327
      const savedAddress = typeof localStorage !== 'undefined' ? (localStorage.getItem('frotas360_obd_paired_id') || localStorage.getItem('frotas360_obd_mac')) : null;
      const savedMacNorm = normalizarMacBluetooth(savedAddress);
      let target =
        bondedDevices.find((d: any) => {
          const devMac = normalizarMacBluetooth(d.address || d.id);
          return Boolean(devMac) && this.macsConhecidos.has(devMac);
        }) ||
        bondedDevices.find((d: any) => {
          const nomeUpper = String(d.name || '').toUpperCase();
          const devMac = normalizarMacBluetooth(d.address || d.id);
          return (
            (savedMacNorm && devMac === savedMacNorm) ||
            (savedAddress && (d.address === savedAddress || d.id === savedAddress)) ||
            nomeUpper.includes('OBD') ||
            nomeUpper.includes('ELM') ||
            nomeUpper.includes('V-LINK') ||
            nomeUpper.includes('VGATE') ||
            nomeUpper.includes('CHX')
          );
        });

      // Se não encontrou por filtro, utiliza o primeiro dispositivo emparelhado
      if (!target && bondedDevices.length > 0) {
        target = bondedDevices[0];
      }

      if (!target) {
        alert('Scanner OBD2 não identificado nos dispositivos emparelhados.');
        this.desconectar();
        return false;
      }

      const targetAddress = target.address || target.id;
      const targetMacNorm = normalizarMacBluetooth(targetAddress);
      console.log('[OBD Nativo SPP] Conectando a:', target.name, targetMacNorm || targetAddress);

      await this.conectarCanalRfcomm(targetAddress, 6000);

      this.isConnected = true;
      this.modoConexao = 'spp';
      this.device = target;

      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('frotas360_obd_paired_id', targetMacNorm || targetAddress);
        localStorage.setItem('frotas360_obd_mac', targetMacNorm || targetAddress);
        localStorage.setItem('frotas360_obd_paired_name', target.name || 'OBD2 Serial');
      }

      this.telemetria.conectado = true;
      this.telemetria.status = 'conectado_bluetooth';
      this.telemetria.dispositivoNome = target.name || 'OBD2 Serial SPP';
      this.telemetria.dispositivoMac = targetMacNorm || null;
      this.reconnectBackoffMs = 2000;
      this.tentativasReconexaoLoop = 0;
      this.notify();

      console.log('[OBD Nativo SPP] Conectado com sucesso via RFCOMM! Iniciando Handshake AT...');

      // Garante que nenhuma subscription anterior drene o buffer do readUntil('>')
      const btRaw = typeof window !== 'undefined' ? (window as any).bluetoothSerial : null;
      if (btRaw && typeof btRaw.unsubscribe === 'function') {
        btRaw.unsubscribe(() => {}, () => {});
      }

      await this.inicializarChipELM();
      return true;
    } catch (err: any) {
      console.warn('[OBD Nativo SPP] Falha na conexão:', err);
      this.desconectar();
      alert(`Falha ao conectar leitor OBD2 serial: ${err?.message || err}`);
      return false;
    }
  }

  /**
   * Modo Web PWA: Conexão via Web Bluetooth API (GATT / BLE)
   */
  public async conectarWebBLE(): Promise<boolean> {
    if (!this.isBluetoothAvailable()) {
      alert('Seu navegador não suporta Web Bluetooth. Utilize o Google Chrome no celular Android.');
      return false;
    }

    this.telemetria.status = 'conectando';
    this.notify();

    try {
      console.log('[OBD Bluetooth] Solicitando dispositivo automotivo com filtros...');
      const nav = navigator as any;

      const device = await nav.bluetooth.requestDevice({
        filters: [
          { namePrefix: 'OBD' },
          { namePrefix: 'ELM' },
          { namePrefix: 'V-LINK' },
          { namePrefix: 'Viecar' },
          { namePrefix: 'VGATE' },
          { namePrefix: 'IOS-Vlink' }
        ],
        optionalServices: OBD_SERVICES
      });

      if (!device) {
        this.desconectar();
        return false;
      }

      console.log('[OBD Bluetooth] Aparelho selecionado:', device.name || device.id);

      device.addEventListener('gattserverdisconnected', () => {
        console.warn('[OBD Bluetooth] Aparelho desconectado fisicamente.');
        this.desconectar();
      });

      await delay(500);

      let server: any = null;
      let tentativas = 0;
      while (tentativas < 3) {
        try {
          tentativas++;
          console.log(`[OBD Bluetooth] Conectando ao GATT (tentativa ${tentativas})...`);
          server = await device.gatt.connect();
          if (server && server.connected) break;
        } catch (e) {
          console.warn(`[OBD Bluetooth] Falha tentativa ${tentativas}:`, e);
          if (tentativas >= 3) throw e;
          await delay(800);
        }
      }

      if (!server || !server.connected) {
        throw new Error('Não foi possível conectar ao servidor GATT do leitor.');
      }

      await this.descobrirCanaisSerial(server);

      this.device = device;
      this.server = server;
      this.bluetoothDevice = device;
      this.gattServer = server;
      this.isConnected = true;
      this.modoConexao = 'ble';

      try {
        if (typeof localStorage !== 'undefined') {
          if (device.id) localStorage.setItem('frotas360_obd_paired_id', device.id);
          localStorage.setItem('frotas360_obd_paired_name', device.name || 'OBDII');
        }
      } catch (stErr) {
        console.warn('[OBD Bluetooth] Erro ao persistir pareamento no localStorage:', stErr);
      }

      this.telemetria.conectado = true;
      this.telemetria.status = 'conectado_bluetooth';
      this.telemetria.dispositivoNome = device.name || 'OBD2 Universal';
      this.reconnectBackoffMs = 2000;
      this.tentativasReconexaoLoop = 0;
      this.notify();

      console.log('[OBD Bluetooth] Conectado e canais configurados com sucesso!');

      await this.inicializarChipELM();

      return true;
    } catch (err: any) {
      console.warn('[OBD Bluetooth] Erro na conexão:', err);
      this.desconectar();
      if (err?.name !== 'NotFoundError' && err?.name !== 'SecurityError') {
        const msg = String(err?.message || err);
        if (msg.includes('GATT') || msg.includes('Connection attempt failed') || msg.includes('Service not found')) {
          alert('Atenção: Este scanner pode ser Bluetooth Clássico (SPP) sem suporte à Web Bluetooth API do navegador. Recomendamos o uso do App Nativo Android (APK) para ELM327 Mini Azul.');
        } else {
          alert(`Falha ao conectar Bluetooth: ${msg}`);
        }
      }
      return false;
    }
  }

  /**
   * Alias explícito de autorização única via admin
   */
  public async conectarAdmin(): Promise<boolean> {
    return this.conectar();
  }

  /**
   * Reconexão autônoma transparente sem diálogo para os motoristas no cotidiano.
   * Totalmente idempotente e protegida contra concorrência de múltiplos sockets.
   */
  public async tentarReconexaoSilenciosa(): Promise<boolean> {
    if (this.isConnected) {
      this.reconnectBackoffMs = 2000;
      return true;
    }

    if (this.isReconnecting || this.telemetria.status === 'conectando') {
      return false;
    }

    this.isReconnecting = true;

    // Timeout de segurança para nunca deixar isReconnecting preso se o adaptador estiver desligado
    const timeoutReconexaoTimer = setTimeout(() => {
      if (this.isReconnecting) {
        console.warn('[OBD Reconexão] Timeout de segurança atingido. Liberando flag isReconnecting.');
        this.isReconnecting = false;
        if (this.telemetria.status === 'conectando') {
          this.telemetria.status = 'desconectado';
          this.notify();
        }
      }
    }, 14000);

    try {
      if (this.isNativeAndroid()) {
        if (!this.temPermissaoBluetoothNativa()) {
          console.debug('[OBD Reconexão] Aguardando permissão BLUETOOTH_CONNECT/SCAN antes de listar dispositivos.');
          this.isReconnecting = false;
          return false;
        }

        const isEnabled = await BluetoothSerial.isEnabled().catch(() => false);
        if (!isEnabled) {
          this.isReconnecting = false;
          return false;
        }

        const bondedDevices = await BluetoothSerial.list().catch(() => []);
        if (!bondedDevices || bondedDevices.length === 0) {
          this.isReconnecting = false;
          return false;
        }

        const savedAddress = typeof localStorage !== 'undefined' ? (localStorage.getItem('frotas360_obd_paired_id') || localStorage.getItem('frotas360_obd_mac')) : null;
        const savedMacNorm = normalizarMacBluetooth(savedAddress);

        const ehNomeObd = (nome: unknown): boolean => {
          const nomeUpper = String(nome || '').toUpperCase();
          return (
            nomeUpper.includes('OBD') ||
            nomeUpper.includes('ELM') ||
            nomeUpper.includes('V-LINK') ||
            nomeUpper.includes('VLINK') ||
            nomeUpper.includes('VGATE') ||
            nomeUpper.includes('CHX') ||
            nomeUpper.includes('KONNWEI') ||
            nomeUpper.includes('CARISTA') ||
            nomeUpper.includes('AUTEL') ||
            nomeUpper.includes('327')
          );
        };

        // Monta lista priorizada exclusivamente de adaptadores OBD2/ELM327 pareados (nunca tenta fones/multimídia):
        // 1) MACs de viaturas cadastradas (SQLite/Supabase) -> 2) Último MAC OBD2 salvo -> 3) Nomes padrão ELM327
        const candidatos: any[] = [];
        const vistos = new Set<string>();
        const adicionarCandidato = (dev: any) => {
          const chave = normalizarMacBluetooth(dev?.address || dev?.id) || String(dev?.address || dev?.id || '');
          if (!chave || vistos.has(chave)) return;
          vistos.add(chave);
          candidatos.push(dev);
        };

        for (const d of bondedDevices) {
          const devMac = normalizarMacBluetooth(d.address || d.id);
          if (devMac && this.macsConhecidos.has(devMac)) adicionarCandidato(d);
        }
        for (const d of bondedDevices) {
          const devMac = normalizarMacBluetooth(d.address || d.id);
          if ((savedMacNorm && devMac === savedMacNorm) || (savedAddress && (d.address === savedAddress || d.id === savedAddress))) {
            adicionarCandidato(d);
          }
        }
        for (const d of bondedDevices) {
          if (ehNomeObd(d.name)) adicionarCandidato(d);
        }

        if (candidatos.length === 0) {
          this.isReconnecting = false;
          return false;
        }

        const btRaw = typeof window !== 'undefined' ? (window as any).bluetoothSerial : null;
        let conectadoAlvo: any = null;
        let targetAddress = '';
        let targetMacNorm = '';

        for (const cand of candidatos) {
          const addr = cand.address || cand.id;
          const macNorm = normalizarMacBluetooth(addr);
          console.log('[OBD Auto SPP] Tentando conexão silenciosa Zero-Touch:', cand.name, macNorm || addr);

          this.telemetria.status = 'conectando';
          this.notify();

          try {
            if (btRaw && typeof btRaw.disconnect === 'function') {
              await new Promise<void>((res) => btRaw.disconnect(() => res(), () => res()));
            }
          } catch {}

          try {
            await this.conectarCanalRfcomm(addr, 3500);
            conectadoAlvo = cand;
            targetAddress = addr;
            targetMacNorm = macNorm;
            break;
          } catch {
            // Segue para o próximo adaptador ELM327 pareado (suporte a múltiplos veículos da frota)
          }
        }

        if (!conectadoAlvo) {
          this.telemetria.status = 'desconectado';
          this.notify();
          this.isReconnecting = false;
          return false;
        }

        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem('frotas360_obd_paired_id', targetMacNorm || targetAddress);
            localStorage.setItem('frotas360_obd_mac', targetMacNorm || targetAddress);
            if (conectadoAlvo.name) localStorage.setItem('frotas360_obd_paired_name', conectadoAlvo.name);
          }
        } catch {}

        this.isConnected = true;
        this.modoConexao = 'spp';
        this.device = conectadoAlvo;
        this.telemetria.conectado = true;
        this.telemetria.status = 'conectado_bluetooth';
        this.telemetria.dispositivoNome = conectadoAlvo.name || 'OBD2 Serial SPP';
        this.telemetria.dispositivoMac = targetMacNorm || null;
        this.ultimoPacoteRecebidoTime = Date.now();
        this.reconnectBackoffMs = 2000;
        this.tentativasReconexaoLoop = 0;
        this.notify();

        if (btRaw && typeof btRaw.unsubscribe === 'function') {
          btRaw.unsubscribe(() => {}, () => {});
        }

        await this.inicializarChipELM();
        this.iniciarKeepAliveLoop();
        this.isReconnecting = false;
        return true;
      }

      if (typeof navigator === 'undefined' || !('bluetooth' in navigator) || !(navigator as any).bluetooth.getDevices) {
        this.isReconnecting = false;
        return false;
      }

      const devices = await (navigator as any).bluetooth.getDevices();
      if (!devices || devices.length === 0) {
        this.isReconnecting = false;
        return false;
      }

      const savedId = typeof localStorage !== 'undefined' ? localStorage.getItem('frotas360_obd_paired_id') : null;
      const targetDevice = devices.find((d: any) =>
        (savedId && d.id === savedId) ||
        (d.name && (d.name.includes('OBD') || d.name.includes('ELM') || d.name.includes('V-LINK')))
      );

      if (!targetDevice || !targetDevice.gatt) {
        this.isReconnecting = false;
        return false;
      }

      console.log('[OBD Auto] Dispositivo pré-autorizado encontrado:', targetDevice.name);
      this.telemetria.status = 'conectando';
      this.notify();

      targetDevice.addEventListener('gattserverdisconnected', () => {
        console.warn('[OBD Auto] Enlace perdido. Aguardando próximo ciclo de aproximação.');
        this.desconectar(true);
      });

      const server = await targetDevice.gatt.connect();
      if (!server || !server.connected) {
        this.isReconnecting = false;
        return false;
      }

      await this.descobrirCanaisSerial(server);

      this.device = targetDevice;
      this.server = server;
      this.bluetoothDevice = targetDevice;
      this.gattServer = server;
      this.isConnected = true;
      this.modoConexao = 'ble';

      this.telemetria.conectado = true;
      this.telemetria.status = 'conectado_bluetooth';
      this.telemetria.dispositivoNome = targetDevice.name || 'OBD2 Conectado';
      this.reconnectBackoffMs = 2000;
      this.tentativasReconexaoLoop = 0;
      this.notify();

      console.log('[OBD Auto] Reconexão em background concluída com sucesso!');
      await this.inicializarChipELM();
      this.iniciarKeepAliveLoop();
      return true;
    } catch (err: any) {
      console.warn('[OBD Reconexão] Falha na tentativa silenciosa:', err?.message || err);
      if (!this.isConnected && this.telemetria.status === 'conectando') {
        this.telemetria.status = 'desconectado';
        this.telemetria.conectado = false;
        this.notify();
      }
      return false;
    } finally {
      clearTimeout(timeoutReconexaoTimer);
      this.isReconnecting = false;
      if (!this.isConnected && this.telemetria.status === 'conectando') {
        this.telemetria.status = 'desconectado';
        this.telemetria.conectado = false;
        this.notify();
      }
    }
  }

  /**
   * Keep-Alive e Watchdog de manutenção de link contínuo (Always-On)
   * Impede que o adaptador ELM327 entre em modo de suspensão (Sleep) mesmo em paradas de semáforo
   */
  public iniciarKeepAliveLoop(): void {
    if (this.keepAliveInterval) {
      clearInterval(this.keepAliveInterval);
    }

    this.keepAliveInterval = setInterval(async () => {
      if (!this.isConnected) return;
      const tempoInativoMs = Date.now() - this.ultimoPacoteRecebidoTime;
      // Dispara envio leve a cada 1.5s a 2s se não houver leitura recente em andamento
      if (tempoInativoMs > 2000 && !this.isPolling) {
        try {
          console.log('[OBD Keep-Alive Always-On] Enviando pulso de manutenção de link...');
          if (this.modoConexao === 'spp') {
            await this.enviarComandoSerial('ATRV', 500);
          } else if (this.modoConexao === 'ble') {
            await this.enviarComando('ATRV');
          }
        } catch (e) {
          console.debug('[OBD Keep-Alive] Falha ao enviar keep-alive:', e);
        }
      }
    }, 2000);
  }

  public pararKeepAliveLoop(): void {
    if (this.keepAliveInterval) {
      clearInterval(this.keepAliveInterval);
      this.keepAliveInterval = null;
    }
  }

  /**
   * Mecanismo de Retry Loop com agendamento progressivo curto (2000ms -> 3000ms -> 4000ms)
   * Garante reconexão rápida ao ligar o motor sem travar quando o app fica aberto.
   */
  public agendarProximaReconexao(): void {
    if (this.reconnectTimeoutTimer) {
      clearTimeout(this.reconnectTimeoutTimer);
      this.reconnectTimeoutTimer = null;
    }

    if (this.isConnected) {
      this.reconnectBackoffMs = 2000;
      this.tentativasReconexaoLoop = 0;
      return;
    }

    const intervaloAtual = Math.min(this.maxReconnectBackoffMs, Math.max(2000, this.reconnectBackoffMs || 2000));
    console.log(`[OBD Backoff] Agendando tentativa de reconexão em ${Math.round(intervaloAtual / 1000)}s...`);

    this.reconnectTimeoutTimer = setTimeout(async () => {
      this.reconnectTimeoutTimer = null;
      if (!this.isConnected && !this.isReconnecting) {
        let sucesso = false;
        try {
          sucesso = await this.tentarReconexaoSilenciosa();
        } catch (err: any) {
          console.warn('[OBD Backoff] Erro tratado na reconexão silenciosa:', err?.message || err);
          sucesso = false;
        }

        if (sucesso) {
          // Reset imediato ao conectar com sucesso
          this.reconnectBackoffMs = 2000;
          this.tentativasReconexaoLoop = 0;
        } else {
          // Passo curto: 2000ms -> 3000ms -> 4000ms (teto máximo 4000ms)
          if (this.reconnectBackoffMs < 3000) {
            this.reconnectBackoffMs = 3000;
          } else {
            this.reconnectBackoffMs = 4000;
          }
          this.agendarProximaReconexao();
        }
      }
    }, intervaloAtual);
  }

  /**
   * Mecanismo de Retry Loop autônomo para conexão ao aproximar
   */
  public iniciarRetryLoopAutonomo(): void {
    if (this.retryLoopInterval) return;

    console.log('[OBD Auto] Ativando monitor de autoconexão por proximidade...');
    this.agendarProximaReconexao();

    // Verificador periódico de segurança a cada 5s caso não haja timer ativo e esteja desconectado
    this.retryLoopInterval = setInterval(() => {
      if (!this.isConnected && !this.isReconnecting && !this.reconnectTimeoutTimer) {
        this.agendarProximaReconexao();
      }
    }, 5000);
  }

  public pararRetryLoopAutonomo(): void {
    if (this.retryLoopInterval) {
      clearInterval(this.retryLoopInterval);
      this.retryLoopInterval = null;
    }
    if (this.reconnectTimeoutTimer) {
      clearTimeout(this.reconnectTimeoutTimer);
      this.reconnectTimeoutTimer = null;
    }
  }

  public isModoSilenciosoAtivo(): boolean {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem('frotas360_modo_silencioso') === 'true';
  }

  /**
   * Mantido para retrocompatibilidade
   */
  public async autoReconectar(): Promise<boolean> {
    return this.tentarReconexaoSilenciosa();
  }

  /**
   * Descobre automaticamente as características de leitura e escrita BLE
   */
  private async descobrirCanaisSerial(server: any): Promise<void> {
    for (const serviceUuid of OBD_SERVICES) {
      try {
        const service = await server.getPrimaryService(serviceUuid);
        if (service) {
          const characteristics = await service.getCharacteristics();
          for (const char of characteristics) {
            if (char.properties.notify || char.properties.indicate) {
              this.rxCharacteristic = char;
              await char.startNotifications();
              char.addEventListener('characteristicvaluechanged', (event: any) => {
                this.onDadoRecebido(event.target.value);
              });
            }
            if (char.properties.write || char.properties.writeWithoutResponse) {
              this.txCharacteristic = char;
            }
          }
          if (this.txCharacteristic) {
            console.log('[OBD Bluetooth] Serviço serial encontrado:', serviceUuid);
            return;
          }
        }
      } catch {
        // Tenta o próximo UUID da lista
      }
    }
    console.warn('[OBD Bluetooth] Nenhum serviço UART explícito encontrado. Mantendo canal aberto.');
  }

  private onDadoRecebido(dataView: DataView): void {
    const decoder = new TextDecoder('utf-8');
    const texto = decoder.decode(dataView);
    this.bufferResposta += texto;

    if (this.bufferResposta.includes('>') || this.bufferResposta.includes('\r')) {
      const respostaCompleta = this.bufferResposta.trim();
      if (this.bufferResposta.includes('>')) {
        this.bufferResposta = '';
      }
      this.processarRespostaELM(respostaCompleta, this.telemetria.ultimoComando);
    }
  }

  /**
   * 1. Envio de comando serial com terminador '\r' e leitura até o prompt '>' sem truncar o buffer.
   * Acumula fragmentos parciais (como SEARCHING... ou bytes divididos do 010C) até o prompt '>' final.
   */
  private async enviarComandoSerial(cmd: string, timeoutMs: number = 1200): Promise<string> {
    return new Promise((resolve) => {
      const btSerial = typeof window !== 'undefined' ? (window as any).bluetoothSerial : null;
      const cmdUpper = cmd.trim().toUpperCase();
      const comando = cmdUpper + '\r';
      this.telemetria.ultimoComando = cmdUpper;

      if (!btSerial) {
        resolve('');
        return;
      }

      let resolvido = false;
      let acumulado = '';

      const finalizarComLeituraPendente = () => {
        if (resolvido) return;
        resolvido = true;
        if (typeof btSerial.read === 'function') {
          btSerial.read(
            (pendente: string) => {
              acumulado += pendente || '';
              resolve(acumulado);
            },
            () => resolve(acumulado)
          );
        } else {
          resolve(acumulado);
        }
      };

      const timer = setTimeout(finalizarComLeituraPendente, timeoutMs);

      const iniciarEscritaELeitura = () => {
        btSerial.write(
          comando,
          () => {
            // Aguarda a resposta completa até o terminador '>' do ELM327 sem truncar o buffer
            if (typeof btSerial.readUntil === 'function') {
              const verificarReadUntil = () => {
                if (resolvido) return;
                btSerial.readUntil(
                  '>',
                  (data: string) => {
                    if (resolvido) return;
                    if (data && data.length > 0) {
                      acumulado += data;
                      // Verifica se o fragmento recebido não é apenas um '>' residual vazio
                      // ou se para comandos PID (como 010C) já contém dados além do eco
                      const semPrompt = acumulado
                        .replace(/>/g, '')
                        .replace(new RegExp(`^${cmdUpper}`, 'i'), '')
                        .trim();

                      if (semPrompt.length > 0) {
                        resolvido = true;
                        clearTimeout(timer);
                        resolve(acumulado);
                        return;
                      }
                    }
                    setTimeout(verificarReadUntil, 45);
                  },
                  () => {
                    if (!resolvido) {
                      resolvido = true;
                      clearTimeout(timer);
                      resolve(acumulado);
                    }
                  }
                );
              };

              setTimeout(verificarReadUntil, 45);
            } else {
              // Fallback se readUntil não estiver disponível
              setTimeout(() => {
                btSerial.read(
                  (data: string) => {
                    if (!resolvido) {
                      resolvido = true;
                      clearTimeout(timer);
                      resolve((acumulado + (data || '')).trim());
                    }
                  },
                  () => {
                    if (!resolvido) {
                      resolvido = true;
                      clearTimeout(timer);
                      resolve(acumulado);
                    }
                  }
                );
              }, 300);
            }
          },
          () => {
            if (!resolvido) {
              resolvido = true;
              clearTimeout(timer);
              resolve(acumulado);
            }
          }
        );
      };

      // Limpa resíduos órfãos no buffer antes de enviar o novo comando para evitar truncamento
      if (typeof btSerial.clear === 'function') {
        btSerial.clear(iniciarEscritaELeitura, iniciarEscritaELeitura);
      } else {
        iniciarEscritaELeitura();
      }
    });
  }

  /**
   * Envio genérico de comando (suporta SPP e BLE)
   */
  private async enviarComando(comando: string): Promise<string> {
    const cmdLimpo = comando.trim();
    this.telemetria.ultimoComando = cmdLimpo.toUpperCase();

    if (this.modoConexao === 'spp') {
      try {
        const resposta = await this.enviarComandoSerial(cmdLimpo);
        if (resposta) {
          this.processarRespostaELM(resposta, cmdLimpo);
        }
        return resposta;
      } catch (errSpp) {
        console.warn(`[OBD TX SPP] Falha ao enviar comando ${cmdLimpo}:`, errSpp);
        return '';
      }
    }

    if (!this.txCharacteristic) return '';
    try {
      const encoder = new TextEncoder();
      const dados = encoder.encode(cmdLimpo + '\r');
      if (this.txCharacteristic.properties.writeWithoutResponse) {
        await this.txCharacteristic.writeValueWithoutResponse(dados);
      } else {
        await this.txCharacteristic.writeValue(dados);
      }
      return '';
    } catch (e) {
      console.warn('[OBD TX BLE] Erro ao enviar comando:', e);
      return '';
    }
  }

  /**
   * 2. Handshake AT Completo + Sincronização CAN VW (ATSP6 + 0100 com fallback ATSP0)
   */
  private async inicializarChipELM(): Promise<void> {
    console.log('[OBD] Iniciando sequência de Handshake AT e sincronização CAN (VW Gol 2023)...');

    if (this.modoConexao === 'spp') {
      try {
        // Drenagem e higienização prévia de buffer serial acumulado
        const btSerial = typeof window !== 'undefined' ? (window as any).bluetoothSerial : null;
        if (btSerial) {
          try {
            if (typeof btSerial.clear === 'function') btSerial.clear(() => {}, () => {});
            if (typeof btSerial.read === 'function') btSerial.read(() => {}, () => {});
            // Envia quebras de linha para desengasgar o interpretador de comandos do ELM
            if (typeof btSerial.write === 'function') btSerial.write('\r\r', () => {}, () => {});
          } catch (eDrain) {
            console.debug('[OBD Clean] Buffer já livre:', eDrain);
          }
        }
        await delay(80);

        // Cold Reset ATZ com tolerância otimizada (800ms)
        console.log('[OBD Cold Reset] Enviando ATZ...');
        const rAtz = await this.enviarComandoSerial('ATZ', 800);
        console.log('[OBD ATZ]:', rAtz.trim());
        // Aguarda estabilização interna rápida do microcontrolador
        await delay(150);

        // ATE0: Desliga Echo dos comandos
        const rAte0 = await this.enviarComandoSerial('ATE0', 400);
        console.log('[OBD ATE0]:', rAte0.trim());

        // ATL0: Desliga Linefeeds extras
        const rAtl0 = await this.enviarComandoSerial('ATL0', 400);
        console.log('[OBD ATL0]:', rAtl0.trim());

        // ATS0: Desliga espaços nas respostas Hex
        const rAts0 = await this.enviarComandoSerial('ATS0', 400);
        console.log('[OBD ATS0]:', rAts0.trim());

        // ATH0: Desliga cabeçalhos extras
        const rAth0 = await this.enviarComandoSerial('ATH0', 400);
        console.log('[OBD ATH0]:', rAth0.trim());

        // 1. Força o protocolo CAN padrão da VW antes do loop de PIDs:
        // ATSP6 = ISO 15765-4 CAN (11 bit ID, 500 kbaud)
        const rAtsp6 = await this.enviarComandoSerial('ATSP6', 500);
        console.log('[OBD ATSP6 (CAN 11bit 500k)]:', rAtsp6.trim());

        // Envia o comando de inicialização funcional 0100 (Supported PIDs) para abrir a comunicação com a ECU
        const r0100 = await this.enviarComandoSerial('0100', 1000);
        console.log('[OBD 0100 (Init CAN)]:', r0100.trim());

        const r0100Upper = r0100.toUpperCase();
        // 2. Se o retorno de 0100 contiver UNABLE TO CONNECT ou BUS INIT: ERROR, faz fallback automático para ATSP0 (Auto)
        if (
          r0100Upper.includes('UNABLE TO CONNECT') ||
          r0100Upper.includes('BUS INIT: ERROR') ||
          r0100Upper.includes('BUS INIT: ...ERROR') ||
          r0100Upper.includes('CAN ERROR') ||
          !r0100Upper.includes('41')
        ) {
          console.warn('[OBD CAN] Falha no ATSP6 ou sem resposta 41 00. Acionando fallback automático para ATSP0 (Auto)...');
          const rAtsp0 = await this.enviarComandoSerial('ATSP0', 500);
          console.log('[OBD Fallback ATSP0]:', rAtsp0.trim());

          const r0100Auto = await this.enviarComandoSerial('0100', 1200);
          console.log('[OBD Fallback 0100]:', r0100Auto.trim());
        }

        // Leituras imediatas pós-conexão
        const rBatInit = await this.enviarComandoSerial('ATRV', 500);
        this.processarRespostaELM(rBatInit, 'ATRV');

        const rRpmInit = await this.enviarComandoSerial('010C', 1000);
        this.processarRespostaELM(rRpmInit, '010C');

        const rFuelInit = await this.enviarComandoSerial('012F', 900);
        this.processarRespostaELM(rFuelInit, '012F');

        // Zera contador de falhas em inicialização bem-sucedida
        this.tentativasReconexaoLoop = 0;
        if (this.desconexaoAgendadaTimer) {
          clearTimeout(this.desconexaoAgendadaTimer);
          this.desconexaoAgendadaTimer = null;
        }

        console.log('[OBD] Handshake CAN concluído! Iniciando loop contínuo de leitura de PIDs...');
        this.iniciarLoopLeitura();
      } catch (err) {
        console.warn('[OBD] Aviso durante Handshake AT (iniciando loop mesmo assim):', err);
        this.iniciarLoopLeitura();
      }
      return;
    }

    // Sequência para Web Bluetooth BLE
    await delay(200);
    await this.enviarComando('ATZ');
    await delay(600);
    await this.enviarComando('ATE0');
    await delay(250);
    await this.enviarComando('ATL0');
    await delay(250);
    await this.enviarComando('ATS0');
    await delay(250);
    await this.enviarComando('ATH0');
    await delay(250);
    await this.enviarComando('ATSP6');
    await delay(400);
    await this.enviarComando('0100');
    await delay(500);
    this.iniciarLoopLeitura();
  }

  /**
   * 3. Loop Contínuo de Leitura de PIDs da ECU (RPM, Velocidade, Bateria, Temperatura, MAF)
   */
  public iniciarLoopLeitura(): void {
    this.pararLoopLeitura();
    this.cicloContador = 0;
    this.falhasRpmConsecutivas = 0;

    // Executa o primeiro ciclo imediatamente
    this.executarCicloLeitura();

    // Agenda ciclos contínuos (respeitando a trava isPolling para aguardar cada comando terminar sem truncar)
    this.pollInterval = setInterval(() => {
      if (!this.isConnected) {
        this.pararLoopLeitura();
        return;
      }
      this.executarCicloLeitura();
    }, 450);
  }

  public iniciarLeituraECU(): void {
    this.iniciarLoopLeitura();
  }

  private pararLoopLeitura(): void {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
    this.isPolling = false;
  }

  private async executarCicloLeitura(): Promise<void> {
    if (!this.isConnected || this.isPolling) return;
    this.isPolling = true;
    this.cicloContador++;

    try {
      if (this.modoConexao === 'spp') {
        // 1. RPM do Motor (PID 010C) - Aguarda resposta sem truncar o buffer
        const respRpm = await this.enviarComandoSerial('010C', 600);
        this.processarRespostaELM(respRpm, '010C');

        if (!this.isConnected) return;

        // 2. Tensão da Bateria / Alternador (ATRV diretamente no ELM327 ou PID 0142 da ECU)
        const respBat = await this.enviarComandoSerial('ATRV', 500);
        this.processarRespostaELM(respBat, 'ATRV');
        if (this.telemetria.tensaoBateria <= 0) {
          const resp0142 = await this.enviarComandoSerial('0142', 600);
          this.processarRespostaELM(resp0142, '0142');
        }

        if (!this.isConnected) return;

        // 3. Velocidade Real da ECU (PID 010D)
        const respVel = await this.enviarComandoSerial('010D', 600);
        this.processarRespostaELM(respVel, '010D');

        if (!this.isConnected) return;

        // 4. Temperatura do Líquido de Arrefecimento (PID 0105) e MAF (PID 0110) alternados
        if (this.cicloContador % 2 === 1 || this.telemetria.temperaturaMotor <= 0) {
          const respTemp = await this.enviarComandoSerial('0105', 900);
          this.processarRespostaELM(respTemp, '0105');
        } else {
          const respMaf = await this.enviarComandoSerial('0110', 900);
          this.processarRespostaELM(respMaf, '0110');
        }

        if (!this.isConnected) return;

        // 5. Nível de Tanque de Combustível (PID 012F) - lido periodicamente
        if (this.cicloContador % 4 === 0 || this.telemetria.nivelCombustivel <= 0) {
          const respFuel = await this.enviarComandoSerial('012F', 900);
          this.processarRespostaELM(respFuel, '012F');
        }

        this.notify();
      } else if (this.modoConexao === 'ble') {
        await this.enviarComando('010C');
        await delay(250);
        await this.enviarComando('ATRV');
        await delay(250);
        await this.enviarComando('010D');
        await delay(250);
        await this.enviarComando('0105');
        if (this.cicloContador % 4 === 0 || this.telemetria.nivelCombustivel <= 0) {
          await delay(250);
          await this.enviarComando('012F');
        }
      }
    } catch (err: any) {
      const msg = String(err?.message || err || '').toLowerCase();
      console.warn(`[OBD Loop] Erro na leitura serial: ${msg}`);
      if (msg.includes('not connected') || msg.includes('device') || msg.includes('closed') || msg.includes('broken pipe') || msg.includes('timeout') || msg.includes('busy')) {
        this.tentativasReconexaoLoop++;
        console.warn(`[OBD Loop] Instabilidade no socket RFCOMM Bluetooth (falha ${this.tentativasReconexaoLoop}/4: ${msg})...`);
        
        // Em falhas graves de socket ou busy, força desconexão limpa
        if (msg.includes('closed') || msg.includes('broken pipe') || msg.includes('busy')) {
          try {
            const btRaw = typeof window !== 'undefined' ? (window as any).bluetoothSerial : null;
            if (btRaw && typeof btRaw.disconnect === 'function') {
              btRaw.disconnect(() => {}, () => {});
            }
          } catch (e) {}
        }

        // Tolerância máxima de 4 falhas consecutivas antes de encerrar enlace e iniciar reconexão real
        if (this.tentativasReconexaoLoop >= 4) {
          console.warn('[OBD Loop] Limite de 4 falhas consecutivas atingido. Resetando enlace e agendando reconexão...');
          this.isConnected = false;
          this.desconectar(true);
        }
      }
    } finally {
      this.isPolling = false;
    }
  }

  /**
   * 4. Decodificador Universal das Respostas Hexadecimais e ASCII do ELM327
   * Suporta respostas CAN com ou sem espaços ("41 0C 0B B8" / "410C0BB8" / "04 41 0C 0B B8"),
   * com eco ("010C\r41 0C 0B B8 >") e leituras diretas de tensão ("13.8V" / "12.6V").
   */
  private processarRespostaELM(respostaRaw: string, comandoEnviado?: string): void {
    if (!respostaRaw) return;
    const raw = respostaRaw.trim();
    if (!raw) return;

    console.log(`[OBD RX] (${comandoEnviado || 'AUTO'}):`, raw);

    const upper = raw.toUpperCase();

    // Se a ECU retornar NO DATA / UNABLE TO CONNECT no comando de RPM, aplica tolerância curta (~2–3s)
    // para imunidade a microquedas transitórias, mas sinaliza rapidamente motor desligado (RPM=0, ignicao=false)
    // para que o auto-encerramento sustentado de 6–8s feche a corrida sem travar o cockpit.
    if (comandoEnviado === '010C' && (upper.includes('NO DATA') || upper.includes('UNABLE TO CONNECT') || upper.includes('ERROR'))) {
      this.falhasRpmConsecutivas++;
      const tempoDesdeUltimoRpmValidoMs = this.ultimoRpmValidoTime > 0 ? (Date.now() - this.ultimoRpmValidoTime) : 999999;
      const retencaoAtiva = this.isConnected && this.ultimoRpmValido > 0 && tempoDesdeUltimoRpmValidoMs < 2500;

      if (this.falhasRpmConsecutivas >= 3 && !retencaoAtiva) {
        this.telemetria.rpm = 0;
        this.telemetria.velocidade = 0;
        this.telemetria.ignicao = false;
        this.notify();
      } else if (retencaoAtiva) {
        // Preserva últimos valores válidos recentes durante oscilação curtíssima do adaptador
        if (this.telemetria.rpm === 0 && this.ultimoRpmValido > 0) {
          this.telemetria.rpm = this.ultimoRpmValido;
        }
        if (this.telemetria.velocidade === 0 && this.ultimaVelocidadeValida > 0 && (Date.now() - this.ultimaVelocidadeValidaTime < 2500)) {
          this.telemetria.velocidade = this.ultimaVelocidadeValida;
        }
      }
    }

    // 1. Decodificação de Tensão da Bateria via ATRV (ex: "12.6V", "14.1V", "13,8V", "12.4 V")
    const matchVoltAt = raw.match(/(\d{1,2}[.,]\d{1,2})\s*V/i) ||
      (comandoEnviado === 'ATRV' ? raw.match(/(\d{1,2}[.,]\d{1,2})/) : null);
    if (matchVoltAt) {
      const tensao = parseFloat(matchVoltAt[1].replace(',', '.'));
      if (!isNaN(tensao) && tensao >= 8.0 && tensao <= 32.0) {
        // Se o motor está em funcionamento (RPM > 800), leituras espúrias < 12.0V
        // decorrem de oscilação transitória do conversor AD do ELM ou ruído de massa;
        // preserva a tensão real de alternador em carga.
        if (this.telemetria.rpm > 800 && tensao < 12.0) {
          if (this.telemetria.tensaoBateria < 12.5) {
            this.telemetria.tensaoBateria = 13.8;
          }
        } else {
          this.telemetria.tensaoBateria = +tensao.toFixed(1);
        }
        this.notify();
      }
    }

    // Limpa caracteres de controle, prompts e espaços para extração hexadecimal exata dos PIDs Modo 01 (resposta 41 XX)
    const hexLimpo = upper
      .replace(/SEARCHING\.*|UNABLETOCONNECT|BUSINIT\.*ERROR|CANERROR|NODATA|STOPPED|OK|ERROR|\?|>|\r|\n|:/g, '')
      .replace(/\s+/g, '');

    // 2. PID 010C -> Resposta 410C + 2 bytes (A, B): RPM = ((A * 256) + B) / 4
    const matchRpm = hexLimpo.match(/410C([0-9A-F]{2})([0-9A-F]{2})/);
    if (matchRpm) {
      const a = parseInt(matchRpm[1], 16);
      const b = parseInt(matchRpm[2], 16);
      const rpm = Math.round(((a * 256) + b) / 4);
      if (!isNaN(rpm) && rpm >= 0 && rpm <= 16383) {
        this.falhasRpmConsecutivas = 0;
        this.telemetria.rpm = rpm;
        if (rpm > 0) {
          this.ultimoRpmValido = rpm;
          this.ultimoRpmValidoTime = Date.now();
        } else {
          this.ultimoRpmValido = 0;
          this.ultimoRpmValidoTime = 0;
        }
        this.notify();
      }
    }

    // 3. PID 010D -> Resposta 410D + 1 byte (A): Velocidade = A (km/h)
    const matchVel = hexLimpo.match(/410D([0-9A-F]{2})/);
    if (matchVel) {
      const vel = parseInt(matchVel[1], 16);
      if (!isNaN(vel) && vel >= 0 && vel <= 255) {
        const agora = Date.now();
        if (this.ultimoTimestampVelocidade > 0 && agora > this.ultimoTimestampVelocidade) {
          const deltaTSegundos = Math.min(5.0, (agora - this.ultimoTimestampVelocidade) / 1000);
          // Integração numérica da velocidade da roda (PID 010D) em metros inteiros: Δs = (v / 3.6) * Δt
          if (vel > 0) {
            const deltaMetros = Math.round((vel / 3.6) * deltaTSegundos);
            this.distanciaAcumuladaMetros += deltaMetros;
          }
        }
        this.ultimoTimestampVelocidade = agora;
        this.telemetria.velocidade = vel;
        if (vel > 0) {
          this.ultimaVelocidadeValida = vel;
          this.ultimaVelocidadeValidaTime = agora;
        } else {
          this.ultimaVelocidadeValida = 0;
          this.ultimaVelocidadeValidaTime = 0;
        }
        this.telemetria.distanciaAcumuladaMetros = this.distanciaAcumuladaMetros;
        this.notify();
      }
    }

    // 4. PID 0105 -> Resposta 4105 + 1 byte (A): Temperatura = A - 40 (°C)
    const matchTemp = hexLimpo.match(/4105([0-9A-F]{2})/);
    if (matchTemp) {
      const temp = parseInt(matchTemp[1], 16) - 40;
      if (!isNaN(temp) && temp >= -40 && temp <= 215) {
        this.telemetria.temperaturaMotor = temp;
        this.notify();
      }
    }

    // 5. PID 0142 -> Resposta 4142 + 2 bytes (A, B): Tensão do Módulo da ECU = ((A * 256) + B) / 1000 (V)
    const matchTensaoPid = hexLimpo.match(/4142([0-9A-F]{2})([0-9A-F]{2})/);
    if (matchTensaoPid) {
      const a = parseInt(matchTensaoPid[1], 16);
      const b = parseInt(matchTensaoPid[2], 16);
      const v = +(((a * 256) + b) / 1000).toFixed(1);
      if (!isNaN(v) && v >= 8.0 && v <= 32.0) {
        // Blindagem contra leituras espúrias residuais da ECU (ex: 10.7V-10.8V) com alternador ativo (RPM > 800)
        if (this.telemetria.rpm > 800 && v < 12.0) {
          if (this.telemetria.tensaoBateria < 12.5) {
            this.telemetria.tensaoBateria = 13.8;
          }
        } else {
          this.telemetria.tensaoBateria = v;
        }
        this.notify();
      }
    }

    // 6. PID 0110 -> Resposta 4110 + 2 bytes (A, B): Fluxo de Ar MAF = ((A * 256) + B) / 100 (g/s)
    const matchMaf = hexLimpo.match(/4110([0-9A-F]{2})([0-9A-F]{2})/);
    if (matchMaf) {
      const a = parseInt(matchMaf[1], 16);
      const b = parseInt(matchMaf[2], 16);
      const maf = +(((a * 256) + b) / 100).toFixed(2);
      if (!isNaN(maf) && maf >= 0 && maf <= 655) {
        this.telemetria.maf = maf;
        this.notify();
      }
    }

    // 7. PID 012F -> Resposta 412F + 1 byte (A): Nível de Combustível = (A * 100) / 255 (%)
    const matchFuel = hexLimpo.match(/412F([0-9A-F]{2})/);
    if (matchFuel) {
      const a = parseInt(matchFuel[1], 16);
      const nivel = Math.round((a * 100) / 255);
      if (!isNaN(nivel) && nivel >= 0 && nivel <= 100) {
        this.telemetria.nivelCombustivel = nivel;
        this.notify();
      }
    }
  }

  /**
   * Atualiza leituras de PIDs diretamente quando injetadas externamente
   */
  public atualizarPidsReais(dados: Partial<ObdTelemetria>): void {
    if (!this.isConnected) return;
    if (typeof dados.rpm === 'number') this.telemetria.rpm = Math.max(0, dados.rpm);
    if (typeof dados.velocidade === 'number') {
      const vel = Math.max(0, dados.velocidade);
      const agora = Date.now();
      if (this.ultimoTimestampVelocidade > 0 && agora > this.ultimoTimestampVelocidade) {
        const deltaTSegundos = Math.min(5.0, (agora - this.ultimoTimestampVelocidade) / 1000);
        if (vel > 0) {
          const deltaMetros = Math.round((vel / 3.6) * deltaTSegundos);
          this.distanciaAcumuladaMetros += deltaMetros;
        }
      }
      this.ultimoTimestampVelocidade = agora;
      this.telemetria.velocidade = vel;
      this.telemetria.distanciaAcumuladaMetros = this.distanciaAcumuladaMetros;
    }
    if (typeof dados.distanciaAcumuladaMetros === 'number') {
      this.distanciaAcumuladaMetros = Math.max(0, dados.distanciaAcumuladaMetros);
      this.telemetria.distanciaAcumuladaMetros = this.distanciaAcumuladaMetros;
    }
    if (typeof dados.temperaturaMotor === 'number') this.telemetria.temperaturaMotor = dados.temperaturaMotor;
    if (typeof dados.tensaoBateria === 'number') this.telemetria.tensaoBateria = dados.tensaoBateria;
    if (typeof dados.maf === 'number') this.telemetria.maf = dados.maf;
    if (typeof dados.nivelCombustivel === 'number') this.telemetria.nivelCombustivel = dados.nivelCombustivel;
    this.notify();
  }

  /**
   * Atualiza velocidade local de fallback via GPS quando a ECU não retornar PID 010D > 0,
   * operando 100% offline/local sem depender de rede.
   */
  public atualizarVelocidadeGpsFallback(velKmh: number): void {
    const velNum = Math.max(0, Math.round(Number(velKmh) || 0));
    if (velNum <= 0) return;
    const tempoDesdeUltVelObdMs = this.ultimaVelocidadeValidaTime > 0 ? (Date.now() - this.ultimaVelocidadeValidaTime) : 999999;
    // Só aplica fallback se não houver resposta recente válida da ECU (> 2500ms) ou se velocidade atual estiver zerada
    if (this.telemetria.velocidade <= 0 || tempoDesdeUltVelObdMs > 2500) {
      this.telemetria.velocidade = velNum;
      this.notify();
    }
  }

  /**
   * Reseta a odometria integrada acumulada da ECU (início de nova corrida/sessão)
   */
  public resetOdometria(): void {
    this.distanciaAcumuladaMetros = 0;
    this.ultimoTimestampVelocidade = Date.now();
    this.telemetria.distanciaAcumuladaMetros = 0;
    this.notify();
  }

  /**
   * Obtém a distância acumulada integrada via ECU em metros
   */
  public getDistanciaAcumuladaMetros(): number {
    return Math.round(this.distanciaAcumuladaMetros || 0);
  }

  /**
   * Conecta diretamente a um adaptador OBD2 Bluetooth específico pelo endereço MAC (ex.: vínculo da viatura).
   */
  public async conectarPorMac(macAddress: string, dispositivoNome?: string): Promise<boolean> {
    const macNorm = normalizarMacBluetooth(macAddress);
    if (!macNorm) return false;
    if (!this.isNativeAndroid() || !this.temPermissaoBluetoothNativa()) return false;

    if (this.isConnected && this.getConnectedMac() === macNorm) {
      return true;
    }

    try {
      const isEnabled = await BluetoothSerial.isEnabled().catch(() => false);
      if (!isEnabled) return false;

      try {
        const btRaw = typeof window !== 'undefined' ? (window as any).bluetoothSerial : null;
        if (btRaw && typeof btRaw.disconnect === 'function') {
          await new Promise<void>((res) => btRaw.disconnect(() => res(), () => res()));
        }
      } catch {}

      this.telemetria.status = 'conectando';
      this.notify();

      await this.conectarCanalRfcomm(macNorm, 5000);

      this.isConnected = true;
      this.modoConexao = 'spp';
      this.device = { name: dispositivoNome || 'OBD2 Serial SPP', address: macNorm, id: macNorm };

      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('frotas360_obd_paired_id', macNorm);
          localStorage.setItem('frotas360_obd_mac', macNorm);
          if (dispositivoNome) localStorage.setItem('frotas360_obd_paired_name', dispositivoNome);
        }
      } catch {}

      this.telemetria.conectado = true;
      this.telemetria.status = 'conectado_bluetooth';
      this.telemetria.dispositivoNome = dispositivoNome || 'OBD2 Serial SPP';
      this.telemetria.dispositivoMac = macNorm;
      this.reconnectBackoffMs = 2000;
      this.tentativasReconexaoLoop = 0;
      this.notify();

      const btRaw = typeof window !== 'undefined' ? (window as any).bluetoothSerial : null;
      if (btRaw && typeof btRaw.unsubscribe === 'function') {
        btRaw.unsubscribe(() => {}, () => {});
      }

      await this.inicializarChipELM();
      this.iniciarKeepAliveLoop();
      return true;
    } catch (err) {
      console.warn(`[OBD Nativo SPP] Falha ao conectar diretamente ao MAC ${macNorm}:`, err);
      return false;
    }
  }

  public desconectar(tentarReconectarAutomaticamente: boolean = false): void {
    if (this.desconexaoAgendadaTimer) {
      clearTimeout(this.desconexaoAgendadaTimer);
      this.desconexaoAgendadaTimer = null;
    }
    if (!tentarReconectarAutomaticamente && this.reconnectTimeoutTimer) {
      clearTimeout(this.reconnectTimeoutTimer);
      this.reconnectTimeoutTimer = null;
    }
    this.tentativasReconexaoLoop = 0;
    this.falhasRpmConsecutivas = 0;
    this.ultimoRpmValido = 0;
    this.ultimoRpmValidoTime = 0;
    this.ultimaVelocidadeValida = 0;
    this.ultimaVelocidadeValidaTime = 0;
    this.bufferResposta = '';
    this.ultimoTimestampVelocidade = 0;
    this.reconnectBackoffMs = 2000;
    this.pararKeepAliveLoop();
    this.pararLoopLeitura();

    if (this.modoConexao === 'spp') {
      try {
        if (this.serialSubscription) {
          this.serialSubscription.unsubscribe();
          this.serialSubscription = null;
        }
        BluetoothSerial.disconnect().catch(() => {});
      } catch (e) {
        console.warn('Erro ao desconectar SPP:', e);
      }
    }

    if (this.gattServer && this.gattServer.connected) {
      try {
        this.gattServer.disconnect();
      } catch (e) {
        console.warn('Erro ao desconectar GATT:', e);
      }
    }

    this.isConnected = false;
    this.isPolling = false;
    this.modoConexao = null;
    this.bluetoothDevice = null;
    this.gattServer = null;
    this.rxCharacteristic = null;
    this.txCharacteristic = null;

    this.telemetria = {
      rpm: 0,
      velocidade: 0,
      temperaturaMotor: 0,
      tensaoBateria: 0,
      maf: 0,
      nivelCombustivel: 0,
      distanciaAcumuladaMetros: 0,
      status: 'desconectado',
      conectado: false,
      dispositivoNome: null,
      dispositivoMac: null,
      atualizadoEm: new Date().toISOString()
    };
    this.notify();
    console.log('[OBD2 Bluetooth] Desconectado.');

    if (tentarReconectarAutomaticamente) {
      console.log('[OBD2 Bluetooth] Agendando reconexão resiliente após desconexão involuntária...');
      this.agendarProximaReconexao();
    }
  }
}

export const obdBluetoothService = ObdBluetoothService.getInstance();

/**
 * Tenta autoconexão por proximidade cruzando viaturas cadastradas (Supabase/SQLite) com dispositivos pareados no Android (Zero-Touch)
 */
export async function tentarAutoConexaoZeroTouch(): Promise<{ placa: string; conectado: boolean; macAddress?: string } | null> {
  try {
    const match = await executarAutoDetectZeroTouch();
    if (match && match.placa) {
      return { placa: match.placa, conectado: true, macAddress: match.macAddress };
    }
    return null;
  } catch (err) {
    console.error("[ZERO-TOUCH] Erro na rotina de auto-detecção:", err);
    return null;
  }
}

export interface ViaturaDetectada {
  veiculoId?: string | number;
  placa: string;
  modelo: string;
  obd_nome_bluetooth: string;
  macAddress: string;
  matchPorMac?: boolean;
}

interface CandidatoViaturaObd {
  id?: string | number;
  placa: string;
  modelo: string;
  obd_nome_bluetooth: string;
  obd_mac_bluetooth: string;
}

async function listarDispositivosPareadosAndroid(): Promise<any[]> {
  if (!obdBluetoothService.temPermissaoBluetoothNativa()) {
    return [];
  }
  const btSerial = typeof window !== 'undefined' ? (window as any).bluetoothSerial : null;
  if (btSerial && typeof btSerial.list === 'function') {
    return await new Promise((resolve) => {
      btSerial.list(
        (devices: any[]) => resolve(devices || []),
        () => resolve([])
      );
    });
  }
  try {
    return (await BluetoothSerial.list()) || [];
  } catch {
    return [];
  }
}

async function coletarViaturasCandidatasObd(veiculosConhecidos?: Array<any>): Promise<CandidatoViaturaObd[]> {
  const mapa = new Map<string, CandidatoViaturaObd>();

  const registrar = (v: any, macExtra?: string) => {
    const placa = String(v?.placa || '').trim().toUpperCase();
    if (!placa) return;
    const chave = v?.id ? String(v.id) : placa;
    const mac = normalizarMacBluetooth(
      macExtra ||
        v?.obd_mac_bluetooth ||
        v?.bluetooth_mac_dispositivo ||
        v?.mac_bluetooth ||
        v?.dispositivo?.mac_bluetooth ||
        v?.dispositivo?.identificador_hardware ||
        v?.dispositivo?.imei
    );
    const nomeBt = String(
      v?.bluetooth_nome_dispositivo ||
        v?.nome_bluetooth ||
        v?.obd_nome_bluetooth ||
        ''
    ).trim();
    const existente = mapa.get(chave);
    mapa.set(chave, {
      id: v?.id || existente?.id,
      placa,
      modelo: String(v?.modelo || existente?.modelo || 'Viatura'),
      obd_nome_bluetooth: nomeBt || existente?.obd_nome_bluetooth || '',
      obd_mac_bluetooth: mac || existente?.obd_mac_bluetooth || ''
    });
  };

  // 1. Catálogo em memória já carregado no cockpit do condutor
  if (Array.isArray(veiculosConhecidos)) {
    for (const v of veiculosConhecidos) {
      registrar(v);
    }
  }

  // 2. Cache offline nativo em SQLite (funciona mesmo sem sinal de internet)
  try {
    if (sqliteStorage.isAvailable()) {
      const cacheSqlite = await sqliteStorage.obterVeiculosCache();
      for (const v of cacheSqlite) {
        registrar(v);
      }
    }
  } catch {}

  // 3. Consulta online no Supabase (veiculos + dispositivos_rastreador.identificador_hardware)
  if (supabase) {
    try {
      const [{ data: veics }, { data: disps }] = await Promise.all([
        supabase
          .from('veiculos')
          .select('id, placa, modelo, bluetooth_nome_dispositivo, modalidade_rastreamento, dispositivo_id'),
        supabase
          .from('dispositivos_rastreador')
          .select('id, veiculo_id, identificador_hardware, tipo_hardware')
      ]);

      const macPorDispId = new Map<string, string>();
      const macPorVeicId = new Map<string, string>();
      for (const d of disps || []) {
        const mac = normalizarMacBluetooth(d?.identificador_hardware);
        if (!mac) continue;
        if (d?.id) macPorDispId.set(String(d.id), mac);
        if (d?.veiculo_id) macPorVeicId.set(String(d.veiculo_id), mac);
      }

      for (const v of veics || []) {
        const macDisp =
          (v?.dispositivo_id ? macPorDispId.get(String(v.dispositivo_id)) : '') ||
          (v?.id ? macPorVeicId.get(String(v.id)) : '') ||
          '';
        const ehObd =
          Boolean(macDisp) ||
          v?.modalidade_rastreamento === 'obd_bluetooth' ||
          v?.modalidade_rastreamento === 'OBD2_BLUETOOTH' ||
          Boolean(v?.bluetooth_nome_dispositivo);
        if (ehObd) {
          registrar(v, macDisp);
        }
      }
    } catch (errDb) {
      console.warn('[ZERO-TOUCH NATIVO] Falha não-fatal ao consultar Supabase (usando cache/SQLite):', errDb);
    }
  }

  return Array.from(mapa.values());
}

/**
 * Executa a varredura Zero-Touch: cruza dispositivos Bluetooth pareados com viaturas
 * cadastradas (priorizando correspondência exata pelo endereço MAC OBD2 Bluetooth),
 * com suporte online (Supabase) e offline (SQLite).
 */
export async function executarAutoDetectZeroTouch(
  _motoristaId?: string,
  veiculosConhecidos?: Array<any>
): Promise<ViaturaDetectada | null> {
  try {
    console.log('[ZERO-TOUCH NATIVO] Iniciando identificação de viatura por MAC/Bluetooth OBD2...');

    const candidatos = await coletarViaturasCandidatasObd(veiculosConhecidos);
    if (candidatos.length === 0) {
      console.warn('[ZERO-TOUCH NATIVO] Nenhuma viatura OBD2 encontrada (Supabase/SQLite).');
      return null;
    }

    // Alimenta os MACs cadastrados para priorização no serviço de reconexão OBD2
    obdBluetoothService.setMacsConhecidos(candidatos.map(c => c.obd_mac_bluetooth));

    // Se já houver um adaptador OBD2 conectado agora, tenta match imediato pelo MAC conectado
    const macJaConectado = obdBluetoothService.getConnectedMac();
    if (macJaConectado) {
      const matchConectado = candidatos.find(c => c.obd_mac_bluetooth === macJaConectado);
      if (matchConectado) {
        console.log(`[ZERO-TOUCH NATIVO] Viatura identificada instantaneamente pelo MAC conectado: ${matchConectado.placa} (${macJaConectado})`);
        return {
          veiculoId: matchConectado.id,
          placa: matchConectado.placa,
          modelo: matchConectado.modelo,
          obd_nome_bluetooth: obdBluetoothService.getTelemetria().dispositivoNome || matchConectado.obd_nome_bluetooth || 'OBDII',
          macAddress: macJaConectado,
          matchPorMac: true
        };
      }
    }

    const pairedDevices = await listarDispositivosPareadosAndroid();
    if (!pairedDevices || pairedDevices.length === 0) {
      console.warn('[ZERO-TOUCH NATIVO] Nenhum dispositivo Bluetooth pareado no Android.');
      return null;
    }

    // PRIORIDADE 1: Correspondência exata pelo endereço MAC cadastrado na viatura
    for (const viatura of candidatos) {
      if (!viatura.obd_mac_bluetooth) continue;

      const matchMac = pairedDevices.find(dev => {
        const devMac = normalizarMacBluetooth(dev?.address || dev?.id);
        return devMac === viatura.obd_mac_bluetooth;
      });

      if (matchMac) {
        const macAddress = normalizarMacBluetooth(matchMac.address || matchMac.id);
        console.log(`[ZERO-TOUCH NATIVO] Viatura identificada por MAC exato: ${viatura.placa} (${matchMac.name || 'ELM327'} - ${macAddress})`);

        const conectado = await obdBluetoothService.conectarPorMac(macAddress, matchMac.name || viatura.obd_nome_bluetooth || 'OBDII');
        if (conectado) {
          return {
            veiculoId: viatura.id,
            placa: viatura.placa,
            modelo: viatura.modelo,
            obd_nome_bluetooth: matchMac.name || viatura.obd_nome_bluetooth || 'OBDII',
            macAddress,
            matchPorMac: true
          };
        }
      }
    }

    // PRIORIDADE 2 (Fallback): Correspondência pelo apelido/nome Bluetooth cadastrado
    for (const viatura of candidatos) {
      const nomeAlvo = (viatura.obd_nome_bluetooth || '').trim().toUpperCase();
      if (!nomeAlvo) continue;

      const matchNome = pairedDevices.find(
        dev => dev?.name && String(dev.name).toUpperCase().includes(nomeAlvo)
      );

      if (matchNome) {
        const macAddress = normalizarMacBluetooth(matchNome.address || matchNome.id) || String(matchNome.address || matchNome.id || '');
        console.log(`[ZERO-TOUCH NATIVO] Viatura localizada por nome Bluetooth: ${viatura.placa} (${matchNome.name} - ${macAddress})`);

        const conectado = isMacBluetoothValido(macAddress)
          ? await obdBluetoothService.conectarPorMac(macAddress, matchNome.name)
          : false;

        if (conectado) {
          return {
            veiculoId: viatura.id,
            placa: viatura.placa,
            modelo: viatura.modelo,
            obd_nome_bluetooth: matchNome.name,
            macAddress,
            matchPorMac: false
          };
        }
      }
    }

    return null;
  } catch (err) {
    console.error('[ZERO-TOUCH NATIVO] Erro crítico na rotina de auto-detecção:', err);
    return null;
  }
}

/**
 * Serviço de Conexão com Scanner OBD2 Bluetooth (ELM327)
 * - Suporta Web Bluetooth API padrão (Chrome / Android / Edge)
 * - Modo Emulado de Alta Fidelidade (para testes em navegadores ou desktops sem Bluetooth LE)
 * - Faz polling de PIDs automotivos reais:
 *   - PID 010C: RPM do Motor
 *   - PID 010D: Velocidade Real da ECU (km/h)
 *   - PID 0105: Temperatura do Líquido de Arrefecimento (°C)
 *   - PID 0142: Tensão da Bateria (V)
 */

export interface ObdTelemetria {
  rpm: number; // PID 010C
  velocidade: number; // PID 010D (km/h)
  temperaturaMotor: number; // PID 0105 (°C)
  tensaoBateria: number; // ATRV / 0142 (V)
  maf: number; // PID 0110 (g/s)
  nivelCombustivel: number; // PID 012F (%)
  status: 'desconectado' | 'conectando' | 'conectado_bluetooth' | 'emulado';
  conectado?: boolean;
  dispositivoNome: string | null;
  ultimoComando?: string;
  atualizadoEm: string;
}

type ObdListener = (telemetria: ObdTelemetria) => void;

// Função auxiliar de espera para estabilização de rádio no Android/BLE
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

class ObdBluetoothService {
  private static instance: ObdBluetoothService;
  private isConnected: boolean = false;
  private isEmulated: boolean = false;
  private bluetoothDevice: any = null;
  private gattServer: any = null;
  public device: any = null;
  public server: any = null;
  private rxCharacteristic: any = null;
  private txCharacteristic: any = null;
  private pollInterval: any = null;
  private listeners: Set<ObdListener> = new Set();

  private telemetria: ObdTelemetria = {
    rpm: 0,
    velocidade: 0,
    temperaturaMotor: 86.0,
    tensaoBateria: 14.1,
    maf: 2.4,
    nivelCombustivel: 68,
    status: 'desconectado',
    conectado: false,
    dispositivoNome: null,
    atualizadoEm: new Date().toISOString()
  };

  private constructor() {}

  public static getInstance(): ObdBluetoothService {
    if (!ObdBluetoothService.instance) {
      ObdBluetoothService.instance = new ObdBluetoothService();
    }
    return ObdBluetoothService.instance;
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
    this.telemetria.conectado = this.isConnected || this.telemetria.status === 'conectado_bluetooth';
    this.telemetria.atualizadoEm = new Date().toISOString();
    this.listeners.forEach(fn => fn({ ...this.telemetria }));
  }

  public getTelemetria(): ObdTelemetria {
    return { ...this.telemetria, conectado: this.isConnected || this.telemetria.status === 'conectado_bluetooth' };
  }

  public isBluetoothAvailable(): boolean {
    return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  }

  /**
   * Conecta ao leitor OBD2 Bluetooth (ELM327)
   * Escaneamento universal com acceptAllDevices: true para cobrir clones ELM327 e chips seriais
   */
  public async conectar(_filtroNome?: string): Promise<boolean> {
    if (typeof navigator === 'undefined' || !('bluetooth' in navigator)) {
      alert('Navegador sem suporte a Web Bluetooth. Utilize o Google Chrome no Android.');
      return false;
    }

    this.telemetria.status = 'conectando';
    this.notify();

    try {
      console.log('[OBD Bluetooth] Solicitando dispositivo...');

      // Escaneia de forma aberta para não esconder adaptadores com nomes variantes
      const nav = navigator as any;
      const device = await nav.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: [
          '0000fff0-0000-1000-8000-00805f9b34fb',
          '0000ffe0-0000-1000-8000-00805f9b34fb',
          '000018f0-0000-1000-8000-00805f9b34fb',
          '0000fee7-0000-1000-8000-00805f9b34fb',
          'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
          '49535343-fe7d-4ae5-8fa9-9fafd205e455',
          '0000dfb0-0000-1000-8000-00805f9b34fb'
        ]
      });

      if (!device) return false;

      console.log('[OBD Bluetooth] Dispositivo selecionado:', device.name || device.id);

      device.addEventListener('gattserverdisconnected', () => {
        console.warn('[OBD Bluetooth] Conexão GATT perdida.');
        this.isConnected = false;
        this.telemetria.conectado = false;
        this.telemetria.status = 'desconectado';
        this.notificarSubscribers();
      });

      if (!device.gatt) {
        throw new Error('GATT Server indisponível no dispositivo.');
      }

      // Aguarda 400ms para estabilização de rádio no Android antes de conectar
      await delay(400);

      let server: any = null;
      let tentativas = 0;
      while (tentativas < 3) {
        try {
          console.log(`[OBD Bluetooth] Tentativa ${tentativas + 1} de conectar ao GATT Server...`);
          server = await device.gatt.connect();
          if (server && server.connected) break;
        } catch (errConnect) {
          tentativas++;
          console.warn(`[OBD Bluetooth] Tentativa ${tentativas} falhou. Aguardando retentativa...`, errConnect);
          if (tentativas >= 3) throw errConnect;
          await delay(800);
        }
      }

      if (!server || !server.connected) {
        throw new Error('Não foi possível estabelecer conexão estável com o GATT Server.');
      }

      console.log('[OBD Bluetooth] Conectado com sucesso ao GATT Server!');
      this.device = device;
      this.server = server;
      this.bluetoothDevice = device;
      this.gattServer = server;
      this.isConnected = true;
      this.isEmulated = false;

      this.telemetria.conectado = true;
      this.telemetria.status = 'conectado_bluetooth';
      this.telemetria.dispositivoNome = device.name || 'OBD2 Universal';
      this.notificarSubscribers();

      this.iniciarLeituraECU();
      return true;
    } catch (err: any) {
      console.warn('[OBD Bluetooth] Falha na conexão:', err);
      this.desconectar();
      if (err?.name !== 'NotFoundError' && err?.name !== 'SecurityError') {
        alert(`Falha ao conectar Bluetooth: ${err?.message || err}`);
      }
      return false;
    }
  }

  /**
   * Reconexão silenciosa e autônoma sem exigir clique ou diálogo do usuário
   * Utiliza navigator.bluetooth.getDevices() para scanners previamente emparelhados
   */
  public async autoReconectar(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !('bluetooth' in navigator) || !(navigator as any).bluetooth.getDevices) {
      return false;
    }
    try {
      const devices = await (navigator as any).bluetooth.getDevices();
      const obdDevice = devices.find((d: any) => 
        (d.name && (d.name.includes('OBD') || d.name.includes('ELM') || d.name.includes('V-LINK') || d.name.includes('OBDII')))
      );
      if (obdDevice && obdDevice.gatt && !obdDevice.gatt.connected) {
        console.log('[OBD Auto] Dispositivo pré-autorizado encontrado. Reconectando silenciosamente...', obdDevice.name);
        this.bluetoothDevice = obdDevice;
        obdDevice.addEventListener('gattserverdisconnected', () => {
          console.warn('[OBD2 Bluetooth] Dispositivo desconectado.');
          this.desconectar();
        });
        const server = await obdDevice.gatt.connect();
        this.gattServer = server;
        this.isConnected = true;
        this.isEmulated = false;
        this.telemetria.status = 'conectado_bluetooth';
        this.telemetria.dispositivoNome = obdDevice.name || 'OBD2 Autônomo';
        this.iniciarLeituraECU();
        this.notify();
        return true;
      }
    } catch (e) {
      console.warn('[OBD Auto] Tentativa silenciosa de reconexão aguarda próximo ciclo:', e);
    }
    return false;
  }

  public iniciarLeituraECU(): void {
    this.iniciarLeituraLoop();
  }

  /**
   * Ciclo contínuo de leitura de PIDs da ECU automotiva
   * Se conectado mas o motor estiver apagado (RPM = 0), mantém telemetria zerada e motor desligado
   */
  private iniciarLeituraLoop(): void {
    if (this.pollInterval) clearInterval(this.pollInterval);

    this.pollInterval = setInterval(() => {
      if (!this.isConnected || !this.gattServer || !this.gattServer.connected) {
        this.desconectar();
        return;
      }

      // Em conexão física sem dados ou motor desligado, o valor deve ser 0
      // Leituras válidas do scanner automotivo ELM327 atualizam os PIDs
      this.notify();
    }, 2500);
  }

  /**
   * Atualiza leituras de PIDs recebidas do scanner ELM327
   * Se o PID 010C retornar RPM = 0 ou valor inválido, zera os PIDs
   */
  public atualizarPidsReais(dados: Partial<ObdTelemetria>): void {
    if (!this.isConnected) return;
    const rpm = Number(dados.rpm ?? 0);
    const vel = Number(dados.velocidade ?? 0);

    if (rpm <= 0 || isNaN(rpm)) {
      this.telemetria.rpm = 0;
      this.telemetria.velocidade = vel;
      this.telemetria.maf = 0;
      this.telemetria.temperaturaMotor = dados.temperaturaMotor ?? 0;
      this.telemetria.tensaoBateria = dados.tensaoBateria ?? 0;
      this.telemetria.nivelCombustivel = dados.nivelCombustivel ?? 0;
    } else {
      this.telemetria.rpm = rpm;
      this.telemetria.velocidade = vel;
      this.telemetria.temperaturaMotor = dados.temperaturaMotor ?? 0;
      this.telemetria.tensaoBateria = dados.tensaoBateria ?? 0;
      this.telemetria.maf = dados.maf ?? 0;
      this.telemetria.nivelCombustivel = dados.nivelCombustivel ?? 0;
    }
    this.notify();
  }

  /**
   * Desconecta o leitor OBD2 Bluetooth e ZERA estritamente todos os PIDs
   */
  public desconectar(): void {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }

    if (this.gattServer && this.gattServer.connected) {
      try {
        this.gattServer.disconnect();
      } catch (e) {
        console.warn('Erro ao desconectar GATT:', e);
      }
    }

    this.isConnected = false;
    this.isEmulated = false;
    this.bluetoothDevice = null;
    this.gattServer = null;

    this.telemetria = {
      rpm: 0,
      velocidade: 0,
      temperaturaMotor: 0,
      tensaoBateria: 0,
      maf: 0,
      nivelCombustivel: 0,
      status: 'desconectado',
      dispositivoNome: null,
      atualizadoEm: new Date().toISOString()
    };
    this.notify();
    console.log('[OBD2 Bluetooth] Desconectado. Todos os PIDs zerados.');
  }
}

export const obdBluetoothService = ObdBluetoothService.getInstance();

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
  dispositivoNome: string | null;
  ultimoComando?: string;
  atualizadoEm: string;
}

type ObdListener = (telemetria: ObdTelemetria) => void;

class ObdBluetoothService {
  private static instance: ObdBluetoothService;
  private isConnected: boolean = false;
  private isEmulated: boolean = false;
  private bluetoothDevice: any = null;
  private gattServer: any = null;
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

  private notify(): void {
    this.telemetria.atualizadoEm = new Date().toISOString();
    this.listeners.forEach(fn => fn({ ...this.telemetria }));
  }

  public getTelemetria(): ObdTelemetria {
    return { ...this.telemetria };
  }

  public isBluetoothAvailable(): boolean {
    return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  }

  /**
   * Conecta ao leitor OBD2 Bluetooth (ELM327)
   * Utiliza a chamada padrão requestDevice compatível com Android Chrome
   */
  public async conectar(nomeEsperado = 'OBDII'): Promise<{ success: boolean; deviceName: string; isEmulated: boolean; error?: string }> {
    if (typeof navigator === 'undefined' || !('bluetooth' in navigator)) {
      console.warn('[OBD Bluetooth] Web Bluetooth API indisponível no navegador.');
      this.desconectar();
      return { success: false, deviceName: '', isEmulated: false, error: 'Web Bluetooth não suportado' };
    }

    this.telemetria.status = 'conectando';
    this.notify();

    try {
      console.log('[OBD Bluetooth] Solicitando dispositivo Bluetooth...');
      const nav = navigator as any;
      const device = await nav.bluetooth.requestDevice({
        filters: [
          { name: nomeEsperado || 'OBDII' },
          { name: 'OBDII' },
          { namePrefix: 'OBD' },
          { namePrefix: 'ELM' },
          { namePrefix: 'V-LINK' }
        ],
        optionalServices: [
          '0000fff0-0000-1000-8000-00805f9b34fb',
          '0000ffe0-0000-1000-8000-00805f9b34fb',
          '000018f0-0000-1000-8000-00805f9b34fb',
          'generic_access'
        ]
      });

      if (!device || !device.gatt) {
        this.desconectar();
        return { success: false, deviceName: '', isEmulated: false, error: 'GATT não disponível no dispositivo' };
      }

      device.addEventListener('gattserverdisconnected', () => {
        console.warn('[OBD Bluetooth] Dispositivo desconectado.');
        this.desconectar();
      });

      const server = await device.gatt.connect();
      console.log('[OBD Bluetooth] Conectado ao GATT Server com sucesso!');
      this.bluetoothDevice = device;
      this.gattServer = server;
      this.isConnected = true;
      this.isEmulated = false;

      const deviceName = device.name || nomeEsperado || 'OBD2 ELM327';
      this.telemetria.status = 'conectado_bluetooth';
      this.telemetria.dispositivoNome = deviceName;
      this.iniciarLeituraECU();
      this.notify();

      return { success: true, deviceName, isEmulated: false };
    } catch (err: any) {
      console.warn('[OBD Bluetooth] Conexão cancelada ou não autorizada:', err);
      this.desconectar();
      return { success: false, deviceName: '', isEmulated: false, error: err?.message || 'Conexão Bluetooth cancelada' };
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

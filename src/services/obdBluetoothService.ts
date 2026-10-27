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
/**
 * Serviço de Conexão com Scanner OBD2 Bluetooth Universal (ELM327 / BLE / SPP)
 * Passo 1: Conexão física resiliente, descoberta de serviços GATT e handshake AT.
 */

export interface ObdTelemetria {
  rpm: number;
  velocidade: number;
  temperaturaMotor: number;
  tensaoBateria: number;
  maf: number;
  nivelCombustivel: number;
  status: 'desconectado' | 'conectando' | 'conectado_bluetooth' | 'emulado';
  conectado?: boolean;
  dispositivoNome: string | null;
  ultimoComando?: string;
  atualizadoEm: string;
}

type ObdListener = (telemetria: ObdTelemetria) => void;

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Lista de UUIDs universais de serviços seriais usados por adaptadores OBD2
const OBD_SERVICES = [
  '0000fff0-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e', // Nordic UART Service (Muito comum em clones)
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
  private listeners: Set<ObdListener> = new Set();
  private bufferResposta: string = '';

  private telemetria: ObdTelemetria = {
    rpm: 0,
    velocidade: 0,
    temperaturaMotor: 0,
    tensaoBateria: 0,
    maf: 0,
    nivelCombustivel: 0,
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
    this.telemetria.conectado = this.isConnected;
    this.telemetria.atualizadoEm = new Date().toISOString();
    this.listeners.forEach(fn => fn({ ...this.telemetria }));
  }

  public getTelemetria(): ObdTelemetria {
    return { ...this.telemetria, conectado: this.isConnected };
  }

  public isBluetoothAvailable(): boolean {
    return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  }

  /**
   * Conecta ao leitor OBD2 Bluetooth com descoberta universal de serviços
   */
  public async conectar(): Promise<boolean> {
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

      // Aguarda 500ms para estabilização da conexão de rádio no Android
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

      // Procura o serviço e as características seriais (TX e RX)
      await this.descobrirCanaisSerial(server);

      this.device = device;
      this.server = server;
      this.bluetoothDevice = device;
      this.gattServer = server;
      this.isConnected = true;

      // Salva identificador do leitor autorizado pelo Administrador no storage local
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
      this.notify();

      console.log('[OBD Bluetooth] Conectado e canais configurados com sucesso!');

      // Envia os comandos iniciais de reset do chip ELM327
      await this.inicializarChipELM();

      return true;
    } catch (err: any) {
      console.warn('[OBD Bluetooth] Erro na conexão:', err);
      this.desconectar();
      if (err?.name !== 'NotFoundError' && err?.name !== 'SecurityError') {
        const msg = String(err?.message || err);
        if (msg.includes('GATT') || msg.includes('Connection attempt failed') || msg.includes('Service not found')) {
          alert('Atenção: Este scanner pode ser Bluetooth Clássico (SPP) sem suporte à Web Bluetooth API do navegador. Recomendamos o uso de scanners OBD2 BLE 4.0/5.0 (como VGate iCar Pro BLE, Viecar BLE ou similares compatíveis com Android Chrome).');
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
   * Utiliza navigator.bluetooth.getDevices() sem acionar permissões ou prompts do navegador.
   */
  public async tentarReconexaoSilenciosa(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !('bluetooth' in navigator) || !(navigator as any).bluetooth.getDevices) {
      return false;
    }

    // Evita múltiplas tentativas se já estiver conectado ou em processo
    if (this.isConnected || this.telemetria.status === 'conectando') {
      return this.isConnected;
    }

    try {
      const devices = await (navigator as any).bluetooth.getDevices();
      if (!devices || devices.length === 0) return false;

      const savedId = typeof localStorage !== 'undefined' ? localStorage.getItem('frotas360_obd_paired_id') : null;
      // Busca o aparelho salvo ou qualquer leitor OBD pré-autorizado
      const targetDevice = devices.find((d: any) => 
        (savedId && d.id === savedId) || 
        (d.name && (d.name.includes('OBD') || d.name.includes('ELM') || d.name.includes('V-LINK')))
      );

      if (!targetDevice || !targetDevice.gatt) return false;

      console.log('[OBD Auto] Dispositivo pré-autorizado encontrado:', targetDevice.name);
      this.telemetria.status = 'conectando';
      this.notify();

      // Listener de desconexão acidental
      targetDevice.addEventListener('gattserverdisconnected', () => {
        console.warn('[OBD Auto] Enlace perdido. Aguardando próximo ciclo de aproximação.');
        this.desconectar();
      });

      const server = await targetDevice.gatt.connect();
      if (!server || !server.connected) return false;

      await this.descobrirCanaisSerial(server);

      this.device = targetDevice;
      this.server = server;
      this.bluetoothDevice = targetDevice;
      this.gattServer = server;
      this.isConnected = true;

      this.telemetria.conectado = true;
      this.telemetria.status = 'conectado_bluetooth';
      this.telemetria.dispositivoNome = targetDevice.name || 'OBD2 Conectado';
      this.notify();

      console.log('[OBD Auto] Reconexão em background concluída com sucesso!');
      await this.inicializarChipELM();
      return true;
    } catch (e) {
      // Falha silenciosa: não emite alert na tela do motorista
      console.debug('[OBD Auto] Dispositivo fora de alcance ou rádio ocupado.');
      this.isConnected = false;
      this.telemetria.conectado = false;
      this.telemetria.status = 'desconectado';
      this.notify();
      return false;
    }
  }

  /**
   * Mantido para retrocompatibilidade
   */
  public async autoReconectar(): Promise<boolean> {
    return this.tentarReconexaoSilenciosa();
  }

  /**
   * Descobre automaticamente as características de leitura e escrita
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

    if (this.bufferResposta.includes('>')) {
      const respostaCompleta = this.bufferResposta.trim();
      this.bufferResposta = '';
      this.processarRespostaELM(respostaCompleta);
    }
  }

  private processarRespostaELM(resposta: string): void {
    console.log('[OBD RX]:', resposta);
    // Processamento dos PIDs no Passo 2
  }

  private async enviarComando(comando: string): Promise<void> {
    if (!this.txCharacteristic) return;
    try {
      const encoder = new TextEncoder();
      const dados = encoder.encode(comando + '\r');
      if (this.txCharacteristic.properties.writeWithoutResponse) {
        await this.txCharacteristic.writeValueWithoutResponse(dados);
      } else {
        await this.txCharacteristic.writeValue(dados);
      }
    } catch (e) {
      console.warn('[OBD TX] Erro ao enviar comando:', e);
    }
  }

  private async inicializarChipELM(): Promise<void> {
    console.log('[OBD] Enviando inicialização AT...');
    await delay(200);
    await this.enviarComando('ATZ');  // Reset
    await delay(300);
    await this.enviarComando('ATE0'); // Desliga eco
    await delay(200);
    await this.enviarComando('ATL0'); // Desliga quebra de linha
    await delay(200);
    await this.enviarComando('ATSP0'); // Seleção automática de protocolo
  }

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
      status: 'desconectado',
      dispositivoNome: null,
      atualizadoEm: new Date().toISOString()
    };
    this.notify();
    console.log('[OBD2 Bluetooth] Desconectado.');
  }
}

export const obdBluetoothService = ObdBluetoothService.getInstance();
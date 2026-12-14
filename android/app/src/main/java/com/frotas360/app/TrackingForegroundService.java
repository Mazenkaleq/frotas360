package com.frotas360.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.location.LocationRequest;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.content.BroadcastReceiver;
import android.content.IntentFilter;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteStatement;
import java.io.File;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Foreground Service de rastreamento do Frotas 360.
 *
 * Modos:
 *  - STANDBY (ação nula / boot / Bluetooth ACL): apenas mantém o processo vivo com a notificação,
 *    SEM WakeLock e SEM GPS (não drena bateria fora de turno).
 *  - TRACKING (ACTION_START_TRACKING): adquire PARTIAL_WAKE_LOCK de CPU e registra o LocationManager
 *    nativo (GPS_PROVIDER, 3s / 3m), armazenando os pontos numa fila nativa que o JS drena via
 *    NativeForegroundService.drainNativeLocations(). Um "tick" nativo a cada 5s acorda a WebView,
 *    evitando o throttling agressivo de timers JS com a tela bloqueada.
 *  - STOP (ACTION_STOP / STOP_SERVICE): libera o WakeLock, remove o GPS e encerra o serviço.
 */
public class TrackingForegroundService extends Service implements LocationListener {
    private static final String TAG = "Frotas360_Tracking";
    private static final String CHANNEL_ID = "frotas360_tracking_channel";
    private static final int NOTIFICATION_ID = 9001;

    public static final String ACTION_START_TRACKING = "START_TRACKING";
    public static final String ACTION_STOP = "STOP_SERVICE";

    public static final String PREFS_NAME = "Frotas360_Prefs";
    public static final String PREF_TRACKING_ATIVO = "tracking_ativo";
    public static final String PREF_VEICULO_ID = "tracking_veiculo_id";
    public static final String PREF_SESSAO_ID = "tracking_sessao_id";
    public static final String PREF_TENANT_ID = "tracking_tenant_id";
    public static final String PREF_SUPABASE_URL = "tracking_supabase_url";
    public static final String PREF_SUPABASE_KEY = "tracking_supabase_key";
    public static final String PREF_ODOMETRO_BASE_KM = "tracking_odometro_base_km";
    public static final String PREF_DISTANCIA_TOTAL_M = "tracking_distancia_total_m";
    public static final String PREF_ULTIMO_ODOMETRO_KM = "tracking_ultimo_odometro_km";

    private static final long WAKELOCK_TIMEOUT_MS = 12L * 60 * 60 * 1000; // teto de segurança: 12h
    private static final long WAKELOCK_RENOVACAO_MS = 30L * 60 * 1000;    // renova o teto a cada 30min
    private static final long INTERVALO_GPS_MS = 1000L;                   // amostragem contínua de 1000ms (1s) para máxima densidade e curvas perfeitas
    private static final float DISTANCIA_MIN_GPS_M = 0f;                  // 0m: sem limiar de distância para evitar saltos em lote
    private static final long INTERVALO_TICK_MS = 5000L;
    private static final long INTERVALO_MIN_GRAVACAO_MS = 1000L;          // Trava estrita anti-duplicidade: mínimo absoluto de 1.000ms
    private static final float DISTANCIA_MIN_PARADO_M = 2.0f;             // Deslocamento mínimo de 2m quando parado/baixa velocidade (< 3 km/h)
    private static final float VELOCIDADE_LIMIAR_PARADO_KMH = 3.0f;       // Limiar para detecção de veículo parado/drift
    private static final int MAX_PONTOS_FILA = 20000;

    // Fila nativa de pontos GPS (sobrevive à suspensão da WebView; drenada pelo JS)
    private static final ConcurrentLinkedQueue<String> filaPontos = new ConcurrentLinkedQueue<>();
    private static final AtomicInteger tamanhoFila = new AtomicInteger(0);

    // Executor em background dedicado para envio HTTP POST ao Supabase sem bloquear a thread de GPS
    private static final ExecutorService httpExecutor = Executors.newSingleThreadExecutor();

    // Contexto de rastreamento configurável dinamicamente pelo JS/WebView
    private static volatile String veiculoIdAtivo = null;
    private static volatile String sessaoIdAtiva = null;
    private static volatile String tenantIdAtivo = "tenant-pmcv";
    private static volatile int ultimoRpm = 0;
    private static volatile boolean ultimaIgnicao = true;
    private static volatile double ultimaTemperaturaMotor = 0.0;
    private static volatile double ultimaTensaoBateria = 0.0;
    private static volatile double ultimaVelocidadeObd = 0.0;
    private static volatile double ultimoMaf = 0.0;
    private static volatile double ultimoNivelCombustivel = 0.0;
    private static volatile long ultimoObdUpdateMs = 0L;
    private static volatile double odometroBaseKm = 0.0;
    private static volatile double ultimoOdometroMonotonicoKm = 0.0;
    private static volatile double distanciaAcumuladaMetros = 0.0;
    private static volatile long ultimoSegundoUtcGravado = -1L;
    private static volatile long inicioSessaoElapsedMs = 0L;
    private static volatile boolean primeiroFixValidoAncorado = false;
    private static volatile double ultimaVelocidadeKmh = 0.0;
    private static volatile double ultimaLatitudeFix = 0.0;
    private static volatile double ultimaLongitudeFix = 0.0;
    private static volatile long ultimoFixTimestampMs = 0L;

    // Configuração Supabase REST API
    private static volatile String supabaseUrl = "https://uyxiudoatazmtxatuitg.supabase.co";
    private static volatile String supabaseAnonKey = "sb_publishable_knvtLX1E4xIAKI5LWmciqw_NN057PBo";

    private static volatile boolean rastreando = false;
    private static volatile NativeEventListener listener;
    private static volatile TrackingForegroundService instancia;

    public interface NativeEventListener {
        /** tipo: "location" (novo ponto na fila) ou "tick" (batimento para manter o JS ativo) */
        void onNativeEvent(String tipo);
    }

    private PowerManager.WakeLock wakeLock;
    private long ultimaRenovacaoWakeLock = 0L;
    private LocationManager locationManager;
    private boolean gpsRegistrado = false;
    private final Handler handler = new Handler(Looper.getMainLooper());

    // HandlerThread dedicado para manter o loop de GPS 100% autônomo com a tela bloqueada
    private HandlerThread gpsThread;
    private Handler gpsHandler;

    // Controle anti-duplicidade em intervalos curtos e observabilidade thread-safe
    private final AtomicLong ultimoTimestampGravacaoMs = new AtomicLong(0L);
    private final AtomicLong ultimoTimestampTentativaWatchdogMs = new AtomicLong(0L);
    private int contadorFalhasWatchdogConsecutivas = 0;
    private double ultimaLatGravada = 0.0;
    private double ultimaLngGravada = 0.0;

    private static final long WATCHDOG_INTERVALO_BASE_MS = 25000L; // Checagem a cada 25s (em vez de 5s agressivo)
    private static final long WATCHDOG_LIMIAR_ESTAGNACAO_MS = 30000L; // Só atua após 30s sem nenhum ponto
    private static final long WATCHDOG_MAX_BACKOFF_MS = 120000L; // Backoff progressivo máximo de 2min

    // Diagnóstico e Batimento Cardíaco (Heartbeat) de tela e energia
    private static final long INTERVALO_HEARTBEAT_MS = 12000L; // Batimento a cada 12 segundos
    private String ultimoProvedorGps = "nenhum";
    private BroadcastReceiver screenAndPowerReceiver = null;
    private SQLiteDatabase localDbInstance = null;
    private static final String NOME_BANCO_DIAGNOSTICO = "frotas360_diag.db";

    private final Runnable heartbeatRunnable = new Runnable() {
        @Override
        public void run() {
            if (!rastreando) return;
            gravarBatimentoDiagnostico("HEARTBEAT");
            handler.postDelayed(this, INTERVALO_HEARTBEAT_MS);
        }
    };

    private final Runnable tickRunnable = new Runnable() {
        @Override
        public void run() {
            if (!rastreando) return;
            garantirWakeLock();
            revalidarGpsSeNecessario();
            processarFilaPendentesSqlite();
            emitir("tick");
            handler.postDelayed(this, INTERVALO_TICK_MS);
        }
    };

    /** Revalida e rearma o listener de GPS com intervalo seguro e backoff progressivo caso o sistema suspenda o fix */
    private void revalidarGpsSeNecessario() {
        if (!rastreando) return;
        long agoraMs = SystemClock.elapsedRealtime();
        long ultimoPontoMs = ultimoTimestampGravacaoMs.get();
        if (ultimoPontoMs <= 0L) {
            // Ainda iniciando captura; dá tempo para o hardware adquirir satélites sem interrupção
            return;
        }

        long ageMs = agoraMs - ultimoPontoMs;
        long ultimaTentativaMs = ultimoTimestampTentativaWatchdogMs.get();

        // Calcula o intervalo mínimo de espera atual com backoff exponencial suave
        long intervaloEsperaAtual = Math.min(
                WATCHDOG_INTERVALO_BASE_MS * (1L + Math.min(contadorFalhasWatchdogConsecutivas, 3)),
                WATCHDOG_MAX_BACKOFF_MS
        );

        if (ageMs > WATCHDOG_LIMIAR_ESTAGNACAO_MS && (agoraMs - ultimaTentativaMs) >= intervaloEsperaAtual) {
            ultimoTimestampTentativaWatchdogMs.set(agoraMs);
            contadorFalhasWatchdogConsecutivas++;
            long ageSegundos = ageMs / 1000L;
            Log.w(TAG, String.format(Locale.US,
                    "Watchdog GPS: %ds sem novos pontos (tentativa #%d, backoff=%ds). Revalidando listeners nativos...",
                    ageSegundos, contadorFalhasWatchdogConsecutivas, intervaloEsperaAtual / 1000L));

            removerGps(false); // Não destrói a HandlerThread, apenas re-registra listeners
            registrarGps();
        }
    }

    // ---------------------------------------------------------------------
    // API estática consumida pela MainActivity / JavascriptInterface
    // ---------------------------------------------------------------------
    public static void setListener(NativeEventListener l) {
        listener = l;
    }

    public static boolean isRastreando() {
        return rastreando;
    }

    public static boolean isWakeLockAtivo() {
        TrackingForegroundService s = instancia;
        return s != null && s.wakeLock != null && s.wakeLock.isHeld();
    }

    /** Permite que a WebView configure o veículo, sessão e credenciais ativas para envio direto */
    public static void configurarContextoRastreamento(String veiculoId, String sessaoId, String tenantId, String url, String anonKey) {
        configurarContextoRastreamento(veiculoId, sessaoId, tenantId, url, anonKey, -1.0);
    }

    public static void configurarContextoRastreamento(String veiculoId, String sessaoId, String tenantId, String url, String anonKey, double odoBase) {
        boolean mudouVeiculo = (veiculoId != null && !veiculoId.isEmpty() && !veiculoId.equals(veiculoIdAtivo));
        if (veiculoId != null && !veiculoId.isEmpty()) veiculoIdAtivo = veiculoId;
        if (mudouVeiculo) {
            ultimoOdometroMonotonicoKm = 0.0;
            ultimoSegundoUtcGravado = -1L;
        }
        if (sessaoId != null && !sessaoId.isEmpty()) {
            if (!sessaoId.equals(sessaoIdAtiva)) {
                // Nova sessão/corrida: zera rigorosamente distância parcial (0 m), âncora de GPS e leituras OBD2 residuais
                double odoAtualizado = odometroBaseKm + (distanciaAcumuladaMetros / 1000.0);
                if (odoAtualizado > ultimoOdometroMonotonicoKm && !mudouVeiculo) {
                    ultimoOdometroMonotonicoKm = Math.round(odoAtualizado * 100.0) / 100.0;
                }
                distanciaAcumuladaMetros = 0.0;
                ultimoRpm = 0;
                ultimaTemperaturaMotor = 0.0;
                ultimaTensaoBateria = 0.0;
                ultimaVelocidadeObd = 0.0;
                ultimaVelocidadeKmh = 0.0;
                ultimoMaf = 0.0;
                ultimoNivelCombustivel = 0.0;
                ultimoObdUpdateMs = 0L;
                ultimaLatitudeFix = 0.0;
                ultimaLongitudeFix = 0.0;
                ultimoFixTimestampMs = 0L;
                ultimoSegundoUtcGravado = -1L;
                inicioSessaoElapsedMs = SystemClock.elapsedRealtime();
                primeiroFixValidoAncorado = false;

                TrackingForegroundService instAtual = instancia;
                if (instAtual != null) {
                    instAtual.ultimaLatGravada = 0.0;
                    instAtual.ultimaLngGravada = 0.0;
                    instAtual.ultimoTimestampGravacaoMs.set(0L);
                }
            }
            sessaoIdAtiva = sessaoId;
        }
        if (tenantId != null && !tenantId.isEmpty()) tenantIdAtivo = tenantId;
        if (url != null && !url.isEmpty()) supabaseUrl = url;
        if (anonKey != null && !anonKey.isEmpty()) supabaseAnonKey = anonKey;
        if (odoBase >= 0.0) {
            // Impede regressão espúria de odômetro para a mesma viatura
            if (!mudouVeiculo && ultimoOdometroMonotonicoKm > 0.0 && odoBase < ultimoOdometroMonotonicoKm) {
                odometroBaseKm = ultimoOdometroMonotonicoKm;
            } else {
                odometroBaseKm = odoBase;
                if (odoBase > ultimoOdometroMonotonicoKm) {
                    ultimoOdometroMonotonicoKm = odoBase;
                }
            }
        }

        TrackingForegroundService s = instancia;
        if (s != null) {
            try {
                SharedPreferences.Editor editor = s.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit();
                if (veiculoIdAtivo != null) editor.putString(PREF_VEICULO_ID, veiculoIdAtivo);
                if (sessaoIdAtiva != null) editor.putString(PREF_SESSAO_ID, sessaoIdAtiva);
                if (tenantIdAtivo != null) editor.putString(PREF_TENANT_ID, tenantIdAtivo);
                if (supabaseUrl != null) editor.putString(PREF_SUPABASE_URL, supabaseUrl);
                if (supabaseAnonKey != null) editor.putString(PREF_SUPABASE_KEY, supabaseAnonKey);
                editor.putFloat(PREF_ODOMETRO_BASE_KM, (float) odometroBaseKm);
                editor.putFloat(PREF_DISTANCIA_TOTAL_M, (float) distanciaAcumuladaMetros);
                editor.putFloat(PREF_ULTIMO_ODOMETRO_KM, (float) ultimoOdometroMonotonicoKm);
                editor.apply();
            } catch (Exception e) {
                Log.w(TAG, "Erro ao persistir contexto em SharedPreferences: " + e.getMessage());
            }
        }
        Log.d(TAG, "Contexto de rastreamento nativo configurado: veiculo=" + veiculoIdAtivo + ", sessao=" + sessaoIdAtiva + ", odoBase=" + odometroBaseKm + ", odoMono=" + ultimoOdometroMonotonicoKm);
        if (sessaoIdAtiva != null && !sessaoIdAtiva.isEmpty() && veiculoIdAtivo != null && !veiculoIdAtivo.isEmpty()) {
            final String sIdProativo = sessaoIdAtiva;
            final String vIdProativo = veiculoIdAtivo;
            final String tIdProativo = tenantIdAtivo != null ? tenantIdAtivo : "tenant-pmcv";
            final double odoProativo = odometroBaseKm;
            httpExecutor.execute(() -> {
                SimpleDateFormat sdfIso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
                sdfIso.setTimeZone(TimeZone.getTimeZone("UTC"));
                garantirSessaoNoSupabaseHttpNativo(sIdProativo, vIdProativo, tIdProativo, sdfIso.format(new Date()), odoProativo);
            });
        }
        if (s != null) {
            s.gravarBatimentoDiagnostico("CONTEXTO_CONFIGURADO");
        }
    }

    /** Atualiza estado de ignição e RPM recebidos do OBD2 para compor os pacotes nativos */
    public static void atualizarTelemetriaObd(int rpm, boolean ignicao) {
        ultimoRpm = Math.max(0, rpm);
        ultimaIgnicao = ignicao;
        ultimoObdUpdateMs = System.currentTimeMillis();
    }

    /** Atualiza telemetria OBD2 completa (RPM, ignição, temp motor, tensão bateria, vel ECU, MAF, nível combustível) */
    public static void atualizarTelemetriaObdCompleta(
            int rpm, boolean ignicao, double tempMotor, double tensaoBateria,
            double velObd, double maf, double nivelCombustivel
    ) {
        ultimoRpm = Math.max(0, rpm);
        ultimaIgnicao = ignicao;
        if (tempMotor > 0 && tempMotor < 220) {
            ultimaTemperaturaMotor = tempMotor;
        } else if (!ignicao && rpm <= 0) {
            ultimaTemperaturaMotor = 0.0;
        }
        if (tensaoBateria > 0 && tensaoBateria < 36) {
            ultimaTensaoBateria = tensaoBateria;
        } else if (!ignicao && rpm <= 0) {
            ultimaTensaoBateria = 0.0;
        }
        ultimaVelocidadeObd = (velObd >= 0 && velObd <= 240) ? velObd : 0.0;
        ultimoMaf = (maf >= 0 && maf <= 500) ? maf : 0.0;
        if (nivelCombustivel > 0 && nivelCombustivel <= 100) {
            ultimoNivelCombustivel = nivelCombustivel;
        }
        ultimoObdUpdateMs = System.currentTimeMillis();
    }

    /** Retorna um snapshot JSON do estado de telemetria consolidado no serviço nativo */
    public static String obterSnapshotTelemetriaJson() {
        try {
            JSONObject obj = new JSONObject();
            obj.put("rpm", ultimoRpm);
            obj.put("ignicao", ultimaIgnicao);
            obj.put("temperatura_motor", ultimaTemperaturaMotor);
            obj.put("tensao_bateria", ultimaTensaoBateria);
            obj.put("velocidade_obd", ultimaVelocidadeObd);
            obj.put("maf", ultimoMaf);
            obj.put("nivel_combustivel", ultimoNivelCombustivel);
            obj.put("velocidade", ultimaVelocidadeKmh);
            obj.put("odometro_km", Math.round((odometroBaseKm + (distanciaAcumuladaMetros / 1000.0)) * 100.0) / 100.0);
            obj.put("distancia_m", distanciaAcumuladaMetros);
            obj.put("latitude", ultimaLatitudeFix);
            obj.put("longitude", ultimaLongitudeFix);
            obj.put("timestamp", ultimoFixTimestampMs > 0 ? ultimoFixTimestampMs : System.currentTimeMillis());
            obj.put("sessao_id", sessaoIdAtiva != null ? sessaoIdAtiva : "");
            obj.put("veiculo_id", veiculoIdAtivo != null ? veiculoIdAtivo : "");
            obj.put("rastreando", rastreando);
            return obj.toString();
        } catch (Exception e) {
            return "{}";
        }
    }

    /** Remove e retorna todos os pontos pendentes como array JSON. */
    public static String drenarPontosJson() {
        StringBuilder sb = new StringBuilder("[");
        String item;
        boolean primeiro = true;
        while ((item = filaPontos.poll()) != null) {
            tamanhoFila.decrementAndGet();
            if (!primeiro) sb.append(',');
            sb.append(item);
            primeiro = false;
        }
        sb.append(']');
        return sb.toString();
    }

    // ---------------------------------------------------------------------
    // Ciclo de vida
    // ---------------------------------------------------------------------
    @Override
    public void onCreate() {
        super.onCreate();
        instancia = this;
        criarCanalNotificacao();
        // Chama startForeground imediatamente no onCreate para atender ao contrato estrito do Android
        // e impedir ForegroundServiceDidNotStartInTimeException
        iniciarEmPrimeiroPlano();

        PowerManager powerManager = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (powerManager != null) {
            wakeLock = powerManager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Frotas360::ForegroundTrackingWakeLock");
            wakeLock.setReferenceCounted(false);
        }
        locationManager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        gravarBatimentoDiagnostico("SERVICO_CRIADO");
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);

        if (ACTION_STOP.equals(action)) {
            pararRastreamento();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
            stopSelf();
            return START_NOT_STICKY;
        }

        iniciarEmPrimeiroPlano();

        boolean trackingAtivoSalvo = prefs.getBoolean(PREF_TRACKING_ATIVO, false);

        if (ACTION_START_TRACKING.equals(action)) {
            iniciarRastreamento();
        } else if (intent == null || trackingAtivoSalvo || rastreando) {
            // Reinício pelo sistema (START_STICKY) durante um turno ou processo recriado com tracking ativo:
            // Restaura credenciais persistidas e reinicia rastreamento resiliente com WakeLock e GPS
            if (veiculoIdAtivo == null) veiculoIdAtivo = prefs.getString(PREF_VEICULO_ID, null);
            if (sessaoIdAtiva == null) sessaoIdAtiva = prefs.getString(PREF_SESSAO_ID, null);
            if (tenantIdAtivo == null) tenantIdAtivo = prefs.getString(PREF_TENANT_ID, "tenant-pmcv");
            if (supabaseUrl == null) supabaseUrl = prefs.getString(PREF_SUPABASE_URL, supabaseUrl);
            if (supabaseAnonKey == null) supabaseAnonKey = prefs.getString(PREF_SUPABASE_KEY, supabaseAnonKey);
            odometroBaseKm = Math.max(odometroBaseKm, prefs.getFloat(PREF_ODOMETRO_BASE_KM, (float) odometroBaseKm));
            distanciaAcumuladaMetros = Math.max(distanciaAcumuladaMetros, prefs.getFloat(PREF_DISTANCIA_TOTAL_M, (float) distanciaAcumuladaMetros));
            ultimoOdometroMonotonicoKm = Math.max(ultimoOdometroMonotonicoKm, prefs.getFloat(PREF_ULTIMO_ODOMETRO_KM, (float) ultimoOdometroMonotonicoKm));
            Log.d(TAG, "onStartCommand: Retomando rastreamento resiliente (START_STICKY / tracking_ativo=true)");
            iniciarRastreamento();
        }

        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        pararRastreamento();
        instancia = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    // ---------------------------------------------------------------------
    // Rastreamento ativo (turno / ignição ligada)
    // ---------------------------------------------------------------------
    private void iniciarRastreamento() {
        rastreando = true;
        try {
            SharedPreferences.Editor ed = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit();
            ed.putBoolean(PREF_TRACKING_ATIVO, true);
            if (veiculoIdAtivo != null) ed.putString(PREF_VEICULO_ID, veiculoIdAtivo);
            if (sessaoIdAtiva != null) ed.putString(PREF_SESSAO_ID, sessaoIdAtiva);
            if (tenantIdAtivo != null) ed.putString(PREF_TENANT_ID, tenantIdAtivo);
            ed.putFloat(PREF_ODOMETRO_BASE_KM, (float) odometroBaseKm);
            ed.putFloat(PREF_DISTANCIA_TOTAL_M, (float) distanciaAcumuladaMetros);
            ed.putFloat(PREF_ULTIMO_ODOMETRO_KM, (float) Math.max(ultimoOdometroMonotonicoKm, odometroBaseKm));
            ed.apply();
        } catch (Exception e) {
            Log.w(TAG, "Erro ao gravar tracking_ativo em SharedPreferences: " + e.getMessage());
        }
        ultimaRenovacaoWakeLock = 0L;
        ultimoTimestampTentativaWatchdogMs.set(SystemClock.elapsedRealtime());
        contadorFalhasWatchdogConsecutivas = 0;
        garantirWakeLock();
        registrarGps();
        registrarReceiverTelaEEnergia();
        handler.removeCallbacks(tickRunnable);
        handler.postDelayed(tickRunnable, INTERVALO_TICK_MS);
        handler.removeCallbacks(heartbeatRunnable);
        handler.postDelayed(heartbeatRunnable, INTERVALO_HEARTBEAT_MS);
        gravarBatimentoDiagnostico("INICIO_RASTREAMENTO");
        Log.d(TAG, "Rastreamento ativo: PARTIAL_WAKE_LOCK adquirido, GPS nativo e Relógio de Diagnóstico registrados.");
    }

    private void pararRastreamento() {
        rastreando = false;
        distanciaAcumuladaMetros = 0.0;
        ultimoRpm = 0;
        ultimaIgnicao = false;
        ultimaTemperaturaMotor = 0.0;
        ultimaTensaoBateria = 0.0;
        ultimaVelocidadeObd = 0.0;
        ultimaVelocidadeKmh = 0.0;
        ultimoMaf = 0.0;
        ultimoNivelCombustivel = 0.0;
        ultimoObdUpdateMs = 0L;
        ultimaLatitudeFix = 0.0;
        ultimaLongitudeFix = 0.0;
        ultimoFixTimestampMs = 0L;
        ultimoSegundoUtcGravado = -1L;
        primeiroFixValidoAncorado = false;
        inicioSessaoElapsedMs = 0L;
        ultimaLatGravada = 0.0;
        ultimaLngGravada = 0.0;
        ultimoTimestampGravacaoMs.set(0L);
        sessaoIdAtiva = null;
        veiculoIdAtivo = null;
        filaPontos.clear();
        tamanhoFila.set(0);
        try {
            getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putBoolean(PREF_TRACKING_ATIVO, false)
                    .putFloat(PREF_DISTANCIA_TOTAL_M, 0.0f)
                    .remove(PREF_SESSAO_ID)
                    .apply();
        } catch (Exception e) {
            Log.w(TAG, "Erro ao limpar tracking_ativo em SharedPreferences: " + e.getMessage());
        }
        gravarBatimentoDiagnostico("FIM_RASTREAMENTO");
        desregistrarReceiverTelaEEnergia();
        handler.removeCallbacks(tickRunnable);
        handler.removeCallbacks(heartbeatRunnable);
        removerGps(true);
        if (wakeLock != null && wakeLock.isHeld()) {
            try {
                wakeLock.release();
            } catch (Exception ignored) {}
        }
        fecharBancoLocal();
        Log.d(TAG, "Rastreamento encerrado: WakeLock liberado, contexto resetado e GPS nativo removido.");
    }

    private void garantirWakeLock() {
        if (wakeLock == null || !rastreando) return;
        long agora = SystemClock.elapsedRealtime();
        try {
            if (!wakeLock.isHeld() || (agora - ultimaRenovacaoWakeLock) >= WAKELOCK_RENOVACAO_MS) {
                // Não-referenciado: um novo acquire(timeout) apenas renova o teto de segurança
                wakeLock.acquire(WAKELOCK_TIMEOUT_MS);
                ultimaRenovacaoWakeLock = agora;
            }
        } catch (Exception e) {
            Log.w(TAG, "Falha ao adquirir WakeLock: " + e.getMessage());
        }
    }

    private void registrarGps() {
        if (gpsRegistrado || locationManager == null) return;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            Log.w(TAG, "Permissão ACCESS_FINE_LOCATION ausente; GPS nativo não registrado.");
            return;
        }

        // Inicializa HandlerThread próprio para isolar o loop de GPS e não depender da MainThread/WebView com tela apagada
        if (gpsThread == null || !gpsThread.isAlive()) {
            gpsThread = new HandlerThread("Frotas360-GpsThread");
            gpsThread.start();
            gpsHandler = new Handler(gpsThread.getLooper());
        }
        Looper targetLooper = gpsThread.getLooper();

        try {
            // Android 12+ (API 31+): Força LocationRequest com QUALITY_HIGH_ACCURACY contínua e maxUpdateDelay=0 (sem batching longo)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                try {
                    LocationRequest request = new LocationRequest.Builder(INTERVALO_GPS_MS)
                        .setQuality(LocationRequest.QUALITY_HIGH_ACCURACY)
                        .setMinUpdateDistanceMeters(DISTANCIA_MIN_GPS_M)
                        .setMinUpdateIntervalMillis(1000L)
                        .setMaxUpdateDelayMillis(0L) // Desativa batching: entrega imediata de cada coordenada capturada sem retenção
                        .build();

                    // Registra GPS_PROVIDER usando o Executor associado à HandlerThread dedicada
                    java.util.concurrent.Executor gpsExecutor = (gpsHandler != null)
                        ? (Runnable r) -> gpsHandler.post(r)
                        : ContextCompat.getMainExecutor(this);

                    locationManager.requestLocationUpdates(
                        LocationManager.GPS_PROVIDER,
                        request,
                        gpsExecutor,
                        this
                    );
                    gpsRegistrado = true;
                    Log.d(TAG, "LocationRequest (QUALITY_HIGH_ACCURACY, maxUpdateDelay=0) registrado no GPS_PROVIDER em HandlerThread (Android S+).");

                    // Adiciona também NETWORK_PROVIDER com alta precisão e sem batching no Android 12+ para redundância imediata
                    if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                        LocationRequest netRequest = new LocationRequest.Builder(INTERVALO_GPS_MS)
                            .setQuality(LocationRequest.QUALITY_HIGH_ACCURACY)
                            .setMinUpdateDistanceMeters(DISTANCIA_MIN_GPS_M)
                            .setMinUpdateIntervalMillis(1000L)
                            .setMaxUpdateDelayMillis(0L)
                            .build();

                        locationManager.requestLocationUpdates(
                            LocationManager.NETWORK_PROVIDER,
                            netRequest,
                            gpsExecutor,
                            this
                        );
                        Log.d(TAG, "LocationRequest (maxUpdateDelay=0) registrado no NETWORK_PROVIDER em HandlerThread (Android S+).");
                    }
                } catch (Throwable t) {
                    Log.w(TAG, "Falha ao registrar LocationRequest no Android S+, usando fallback: " + t.getMessage());
                }
            }

            // Fallback / Registro Padrão de Alta Precisão no HandlerThread do Foreground Service
            if (!gpsRegistrado && locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                locationManager.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER,
                    INTERVALO_GPS_MS,
                    DISTANCIA_MIN_GPS_M,
                    this,
                    targetLooper != null ? targetLooper : Looper.getMainLooper()
                );
                gpsRegistrado = true;
                Log.d(TAG, "GPS_PROVIDER registrado com sucesso em HandlerThread nativo.");
            }

            // Provedor complementar (NETWORK_PROVIDER) para cobrir túneis, garagens e transições (fallback legacy)
            if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER) && Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
                locationManager.requestLocationUpdates(
                    LocationManager.NETWORK_PROVIDER,
                    INTERVALO_GPS_MS,
                    DISTANCIA_MIN_GPS_M,
                    this,
                    targetLooper != null ? targetLooper : Looper.getMainLooper()
                );
                gpsRegistrado = true;
                Log.d(TAG, "NETWORK_PROVIDER registrado como suporte contínuo em segundo plano.");
            }
        } catch (SecurityException se) {
            Log.w(TAG, "SecurityException ao registrar GPS: " + se.getMessage());
        } catch (Exception e) {
            Log.w(TAG, "Erro ao registrar GPS: " + e.getMessage());
        }
    }

    private void removerGps(boolean encerrarThread) {
        if (locationManager != null) {
            try {
                locationManager.removeUpdates(this);
            } catch (Exception ignored) {}
        }
        gpsRegistrado = false;
        if (encerrarThread && gpsThread != null) {
            try {
                gpsThread.quitSafely();
            } catch (Exception ignored) {}
            gpsThread = null;
            gpsHandler = null;
        }
    }

    private void removerGps() {
        removerGps(true);
    }

    // ---------------------------------------------------------------------
    // LocationListener
    // ---------------------------------------------------------------------
    @Override
    public void onLocationChanged(Location loc) {
        if (!rastreando || loc == null) return;
        garantirWakeLock();

        long agoraMs = SystemClock.elapsedRealtime();
        long ultimoMs = ultimoTimestampGravacaoMs.get();
        long diffTempo = agoraMs - ultimoMs;

        // 1. Trava anti-duplicidade estrita de rajada: bloqueia absolutamente qualquer disparo < 1.000 ms
        if (ultimoMs > 0L && diffTempo < INTERVALO_MIN_GRAVACAO_MS) {
            return;
        }

        // Velocidade GPS e OBD2 atuais para validar fix frio/rede no arranque (início estrito em 0 m)
        float velGpsFloatKmh = loc.hasSpeed() && loc.getSpeed() >= 0 ? (loc.getSpeed() * 3.6f) : 0f;
        boolean obdRecenteCheck = ultimoObdUpdateMs > 0 && (System.currentTimeMillis() - ultimoObdUpdateMs) <= 15000L;
        double velObdAtualKmh = (obdRecenteCheck && ultimaIgnicao && ultimaVelocidadeObd > 0) ? ultimaVelocidadeObd : 0.0;
        float precisaoInicialM = loc.hasAccuracy() ? loc.getAccuracy() : 999f;
        String provedorFix = loc.getProvider() != null ? loc.getProvider() : "gps";
        long idadeSessaoMs = inicioSessaoElapsedMs > 0L ? (agoraMs - inicioSessaoElapsedMs) : 999999L;

        // Ignora fix frio de rede (NETWORK_PROVIDER) ou impreciso (> 25m) nos primeiros segundos quando parado (0 km/h),
        // impedindo saltos artificiais de ~80m na abertura da corrida.
        if (!primeiroFixValidoAncorado) {
            boolean ehRedeFrio = LocationManager.NETWORK_PROVIDER.equals(provedorFix) && idadeSessaoMs < 15000L;
            boolean imprecisoNoArranque = precisaoInicialM > 25f && velGpsFloatKmh < 1.5f && velObdAtualKmh < 1.5;
            if (ehRedeFrio || imprecisoNoArranque) {
                Log.d(TAG, String.format(Locale.US,
                    "[ZeroMetrosGuard] Fix inicial frio/impreciso ignorado (prov=%s, acc=%.1fm, velGps=%.1f, velObd=%.1f)",
                    provedorFix, precisaoInicialM, velGpsFloatKmh, velObdAtualKmh));
                return;
            }
        }

        // Calcula distância em relação ao último ponto gravado (0.0m no primeiro ponto ancorado da sessão)
        float distanciaDeslocamento = 0f;
        if (primeiroFixValidoAncorado && ultimoMs > 0L && (ultimaLatGravada != 0.0 || ultimaLngGravada != 0.0)) {
            float[] results = new float[1];
            Location.distanceBetween(ultimaLatGravada, ultimaLngGravada, loc.getLatitude(), loc.getLongitude(), results);
            distanciaDeslocamento = results[0];
        }

        // Velocidade estimada em km/h
        float velKmh = velGpsFloatKmh;

        // 2. Trava anti-drift calibrada: exige deslocamento mínimo de 2.0m quando em baixa velocidade / parado (< 3.0 km/h)
        if (primeiroFixValidoAncorado && ultimoMs > 0L && velKmh < VELOCIDADE_LIMIAR_PARADO_KMH && velObdAtualKmh < 1.5 && distanciaDeslocamento < DISTANCIA_MIN_PARADO_M) {
            return;
        }

        // Bloqueia salto inicial de GPS com veículo parado (vel GPS == 0 e vel ECU == 0) nos primeiros 12s da sessão
        if (primeiroFixValidoAncorado && idadeSessaoMs < 12000L && velKmh < 1.5f && velObdAtualKmh < 1.5 && (distanciaDeslocamento > 15f || precisaoInicialM > 25f)) {
            Log.d(TAG, String.format(Locale.US,
                "[ZeroMetrosGuard] Salto inicial parado ignorado (dist=%.1fm, acc=%.1fm, idade=%dms)",
                distanciaDeslocamento, precisaoInicialM, idadeSessaoMs));
            return;
        }

        ultimoTimestampGravacaoMs.set(agoraMs);
        contadorFalhasWatchdogConsecutivas = 0; // Ponto recebido com sucesso: reseta contador de falhas do watchdog
        ultimaLatGravada = loc.getLatitude();
        ultimaLngGravada = loc.getLongitude();
        ultimoProvedorGps = provedorFix;
        boolean eraPrimeiroFixDaSessao = !primeiroFixValidoAncorado;
        primeiroFixValidoAncorado = true;

        // Log estruturado de Fix GPS nativo para observabilidade em tempo real
        boolean telaLigada = false;
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT_WATCH) {
                    telaLigada = pm.isInteractive();
                } else {
                    telaLigada = pm.isScreenOn();
                }
            }
        } catch (Exception ignored) {}

        float precisaoM = loc.hasAccuracy() ? loc.getAccuracy() : 999f;

        // 3. Filtro Suave e Preciso de GPS (Regra de Não Regressão em Tela Aberta):
        // Com tela aberta (telaLigada == true), mantém 100% o comportamento original intacto.
        // Com tela bloqueada (telaLigada == false), descarta leituras imprecisas (precisao > 55m em curto intervalo ou > 70m)
        // e saltos anômalos de coordenadas (velocidade calculada > 130 km/h com deslocamento > 50m),
        // mas permite fallback automático se passar mais de 15s sem fix para nunca interromper a gravação em sinal fraco.
        if (!telaLigada && ultimoMs > 0L) {
            long tempoSemPontoMs = diffTempo;
            if (precisaoM > 55f && tempoSemPontoMs < 15000L) {
                Log.d(TAG, String.format(Locale.US,
                    "[FiltroGPS_TelaBloqueada] Ponto impreciso descartado (precisao=%.1fm > 55m, semPonto=%dms)",
                    precisaoM, tempoSemPontoMs));
                return;
            }

            if (diffTempo > 0L) {
                float velCalculadaKmh = (distanciaDeslocamento / (diffTempo / 1000f)) * 3.6f;
                if (distanciaDeslocamento > 50f && velCalculadaKmh > 130f && tempoSemPontoMs < 15000L) {
                    Log.d(TAG, String.format(Locale.US,
                        "[FiltroGPS_TelaBloqueada] Salto anômalo descartado (dist=%.1fm, velCalc=%.1f km/h > 130 km/h)",
                        distanciaDeslocamento, velCalculadaKmh));
                    return;
                }
            }
        }
        String sessaoIdLog = (sessaoIdAtiva != null && !sessaoIdAtiva.isEmpty()) ? sessaoIdAtiva : "sem_sessao";
        Log.i(TAG, String.format(Locale.US,
                "[Frotas360_FixGPS] sessao=%s | lat=%.6f | lng=%.6f | vel_kmh=%.1f | precisao_m=%.1f | tela_ligada=%b",
                sessaoIdLog, loc.getLatitude(), loc.getLongitude(), velKmh, precisaoM, telaLigada));

        try {
            final String pontoUuid = UUID.randomUUID().toString();
            final double lat = loc.getLatitude();
            final double lng = loc.getLongitude();
            final double velGps = loc.hasSpeed() && loc.getSpeed() >= 0 ? +(loc.getSpeed() * 3.6f) : 0.0;
            final boolean obdRecente = ultimoObdUpdateMs > 0 && (System.currentTimeMillis() - ultimoObdUpdateMs) <= 15000L;
            final double vel = (obdRecente && ultimaIgnicao && ultimaVelocidadeObd > 0) ? ultimaVelocidadeObd : velGps;
            final double acc = loc.hasAccuracy() ? loc.getAccuracy() : 999.0;
            final double alt = loc.hasAltitude() ? loc.getAltitude() : 0.0;
            final double head = loc.hasBearing() ? loc.getBearing() : -1.0;
            final String prov = loc.getProvider() != null ? loc.getProvider() : "gps";
            final long ts = loc.getTime() > 0 ? loc.getTime() : System.currentTimeMillis();
            final long segundoUtc = ts / 1000L;

            // Trava estrita anti-duplicidade por segundo UTC no serviço nativo
            if (segundoUtc == ultimoSegundoUtcGravado) {
                return;
            }
            ultimoSegundoUtcGravado = segundoUtc;

            final int rpmSnap = ultimoRpm;
            final boolean ignSnap = ultimaIgnicao;
            final double tempMotorSnap = ultimaTemperaturaMotor;
            final double tensaoBateriaSnap = ultimaTensaoBateria;

            // CÁLCULO NATIVO MONOTÔNICO DE DISTÂNCIA E ODÔMETRO (início estrito em 0m; só acumula com movimento real e boa precisão)
            double deltaMetros = 0.0;
            boolean emMovimentoConfirmado = (vel >= 1.5) || (velObdAtualKmh >= 1.5) || (acc <= 20.0 && distanciaDeslocamento >= 5.0f && idadeSessaoMs >= 10000L);
            boolean deslocamentoFisicamenteValido = !eraPrimeiroFixDaSessao
                && emMovimentoConfirmado
                && acc <= 25.0
                && distanciaDeslocamento >= 2.0f
                && distanciaDeslocamento <= 1500.0f;
            if (deslocamentoFisicamenteValido && diffTempo > 0L) {
                double velMediaTrechoMs = distanciaDeslocamento / Math.max(1.0, diffTempo / 1000.0);
                if (velMediaTrechoMs > 50.0) { // > 180 km/h: salto espúrio
                    deslocamentoFisicamenteValido = false;
                }
            }
            if (deslocamentoFisicamenteValido) {
                deltaMetros = Math.round(distanciaDeslocamento * 100.0) / 100.0;
                distanciaAcumuladaMetros += deltaMetros;
            }
            final double distanciaMFinal = deltaMetros;
            double odometroCalculadoBruto = Math.round((odometroBaseKm + (distanciaAcumuladaMetros / 1000.0)) * 100.0) / 100.0;
            if (ultimoOdometroMonotonicoKm > 0.0 && odometroCalculadoBruto < ultimoOdometroMonotonicoKm) {
                odometroCalculadoBruto = Math.round((ultimoOdometroMonotonicoKm + (deltaMetros / 1000.0)) * 100.0) / 100.0;
            }
            ultimoOdometroMonotonicoKm = Math.max(ultimoOdometroMonotonicoKm, odometroCalculadoBruto);
            final double odometroCalculadoKm = ultimoOdometroMonotonicoKm;

            // Persiste progresso de distância/odômetro em SharedPreferences para sobreviver a reinícios START_STICKY sem regressão
            if (deltaMetros > 0.0) {
                try {
                    getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
                        .putFloat(PREF_DISTANCIA_TOTAL_M, (float) distanciaAcumuladaMetros)
                        .putFloat(PREF_ULTIMO_ODOMETRO_KM, (float) ultimoOdometroMonotonicoKm)
                        .apply();
                } catch (Exception ignored) {}
            }

            ultimaVelocidadeKmh = vel;
            ultimaLatitudeFix = lat;
            ultimaLongitudeFix = lng;
            ultimoFixTimestampMs = ts;

            SimpleDateFormat sdfIso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
            sdfIso.setTimeZone(TimeZone.getTimeZone("UTC"));
            final String capturadoIso = sdfIso.format(new Date(ts));

            // 1. PERSISTÊNCIA IMEDIATA NO SQLITE NATIVO ANTES DE QUALQUER REDE OU MEMÓRIA (ETAPA 1 e 2)
            gravarPontoGpsFilaSqlite(
                pontoUuid,
                sessaoIdAtiva != null ? sessaoIdAtiva : "sem_sessao",
                veiculoIdAtivo != null ? veiculoIdAtivo : "sem_veiculo",
                tenantIdAtivo != null ? tenantIdAtivo : "tenant-pmcv",
                lat, lng, vel, acc, alt, head,
                rpmSnap,
                ignSnap ? 1 : 0,
                tempMotorSnap,
                tensaoBateriaSnap,
                distanciaMFinal,
                odometroCalculadoKm,
                prov,
                capturadoIso,
                segundoUtc
            );

            // 2. Fila em memória para consumo do JS quando a WebView estiver ativa
            JSONObject o = new JSONObject();
            o.put("uuid", pontoUuid);
            o.put("lat", lat);
            o.put("lng", lng);
            o.put("accuracy", acc);
            o.put("speed", vel > 0 ? (vel / 3.6) : (loc.hasSpeed() ? loc.getSpeed() : -1));
            o.put("heading", head);
            o.put("altitude", alt);
            o.put("timestamp", ts);
            o.put("provider", prov);
            o.put("rpm", rpmSnap);
            o.put("ignicao", ignSnap);
            o.put("temperatura_motor", tempMotorSnap);
            o.put("tensao_bateria", tensaoBateriaSnap);
            o.put("distancia_m", distanciaMFinal);
            o.put("odometro_km", odometroCalculadoKm);

            filaPontos.offer(o.toString());
            if (tamanhoFila.incrementAndGet() > MAX_PONTOS_FILA) {
                if (filaPontos.poll() != null) tamanhoFila.decrementAndGet();
            }

            // 3. Envio HTTP POST 100% autônomo diretamente para o Supabase em background thread com confirmação e marcação de sync
            String sessaoIdSnapshot = sessaoIdAtiva;
            if (sessaoIdSnapshot == null || sessaoIdSnapshot.isEmpty()) {
                try {
                    sessaoIdSnapshot = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getString(PREF_SESSAO_ID, null);
                } catch (Exception ignored) {}
            }
            despacharPontoHttpNativo(pontoUuid, sessaoIdSnapshot, loc, vel, capturadoIso, distanciaMFinal, odometroCalculadoKm, rpmSnap, ignSnap, tempMotorSnap, tensaoBateriaSnap);
        } catch (Exception e) {
            Log.w(TAG, "Falha ao serializar/persistir ponto GPS: " + e.getMessage());
        }
        emitir("location");
    }

    /**
     * Gravação transacional do ponto GPS no banco SQLite nativo frotas360_diag.db (tabela gps_queue_nativa).
     */
    private void gravarPontoGpsFilaSqlite(
        String pontoUuid, String sessaoId, String veiculoId, String tenantId,
        double lat, double lng, double vel, double acc, double alt, double rumo,
        int rpm, int ignicao, double tempMotor, double tensaoBateria,
        double distanciaM, double odometroKm, String provedor, String capturadoEmIso, long segundoUtc
    ) {
        httpExecutor.execute(() -> {
            try {
                SQLiteDatabase db = obterOuCriarBancoLocal();
                if (db != null && db.isOpen()) {
                    String veicSegundoChave = veiculoId + "_" + segundoUtc;
                    String sql = "INSERT OR IGNORE INTO gps_queue_nativa (" +
                        "ponto_uuid, sessao_id, veiculo_id, tenant_id, " +
                        "latitude, longitude, velocidade, precisao, altitude, rumo, " +
                        "rpm, ignicao, temperatura_motor, tensao_bateria, distancia_percorrida_m, odometro_km, provedor, capturado_em, veiculo_segundo_utc, sync_status, tentativas, criado_em" +
                        ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 0, ?);";
                    SQLiteStatement stmt = db.compileStatement(sql);
                    stmt.bindString(1, pontoUuid);
                    stmt.bindString(2, sessaoId);
                    stmt.bindString(3, veiculoId);
                    stmt.bindString(4, tenantId);
                    stmt.bindDouble(5, lat);
                    stmt.bindDouble(6, lng);
                    stmt.bindDouble(7, vel);
                    stmt.bindDouble(8, acc);
                    stmt.bindDouble(9, alt);
                    stmt.bindDouble(10, rumo);
                    stmt.bindLong(11, rpm);
                    stmt.bindLong(12, ignicao);
                    stmt.bindDouble(13, tempMotor);
                    stmt.bindDouble(14, tensaoBateria);
                    stmt.bindDouble(15, distanciaM);
                    stmt.bindDouble(16, odometroKm);
                    stmt.bindString(17, provedor);
                    stmt.bindString(18, capturadoEmIso);
                    stmt.bindString(19, veicSegundoChave);
                    stmt.bindString(20, capturadoEmIso);
                    stmt.executeInsert();
                    stmt.close();
                }
            } catch (Throwable t) {
                Log.w(TAG, "Erro ao persistir ponto na gps_queue_nativa SQLite: " + t.getMessage());
            }
        });
    }

    /**
     * Atualiza o estado de sincronização do ponto na fila SQLite nativa.
     */
    private static void marcarPontoSincronizadoSqlite(Context context, String pontoUuid, boolean sucesso, String erroMsg) {
        if (pontoUuid == null || pontoUuid.isEmpty()) return;
        httpExecutor.execute(() -> {
            TrackingForegroundService s = instancia;
            SQLiteDatabase db = (s != null) ? s.obterOuCriarBancoLocal() : null;
            if (db == null || !db.isOpen()) {
                if (context != null) {
                    try {
                        File dbFile = context.getDatabasePath(NOME_BANCO_DIAGNOSTICO);
                        if (dbFile.exists()) {
                            db = SQLiteDatabase.openDatabase(dbFile.getAbsolutePath(), null, SQLiteDatabase.OPEN_READWRITE);
                        }
                    } catch (Throwable ignored) {}
                }
            }
            if (db != null && db.isOpen()) {
                try {
                    SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
                    sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
                    String agoraIso = sdf.format(new Date());

                    if (sucesso) {
                        String sql = "UPDATE gps_queue_nativa SET sync_status = 'SYNCED', ultima_tentativa_em = ? WHERE ponto_uuid = ?;";
                        SQLiteStatement stmt = db.compileStatement(sql);
                        stmt.bindString(1, agoraIso);
                        stmt.bindString(2, pontoUuid);
                        stmt.executeUpdateDelete();
                        stmt.close();

                        // Purga preventiva: mantém registros sincronizados com teto de 1000 linhas mais recentes
                        db.execSQL("DELETE FROM gps_queue_nativa WHERE sync_status = 'SYNCED' AND id NOT IN (" +
                            "SELECT id FROM gps_queue_nativa WHERE sync_status = 'SYNCED' ORDER BY id DESC LIMIT 1000);");
                    } else {
                        String sql = "UPDATE gps_queue_nativa SET tentativas = tentativas + 1, ultima_tentativa_em = ?, ultimo_erro = ? WHERE ponto_uuid = ?;";
                        SQLiteStatement stmt = db.compileStatement(sql);
                        stmt.bindString(1, agoraIso);
                        stmt.bindString(2, erroMsg != null ? erroMsg : "Falha HTTP");
                        stmt.bindString(3, pontoUuid);
                        stmt.executeUpdateDelete();
                        stmt.close();
                    }
                } catch (Throwable t) {
                    Log.w(TAG, "Erro ao atualizar status do ponto " + pontoUuid + " no SQLite: " + t.getMessage());
                }
            }
        });
    }

    private static String lerCorpoErroHttp(HttpURLConnection conn) {
        try {
            InputStream errStream = conn.getErrorStream();
            if (errStream == null) return "";
            byte[] buf = new byte[1024];
            int n;
            StringBuilder sb = new StringBuilder();
            while ((n = errStream.read(buf)) != -1 && sb.length() < 2048) {
                sb.append(new String(buf, 0, n, StandardCharsets.UTF_8));
            }
            errStream.close();
            return sb.toString();
        } catch (Exception ignored) {
            return "";
        }
    }

    /**
     * Garante a existência da linha pai em public.sessoes_viatura (colunas reais exatas) via REST
     * com resolution=ignore-duplicates antes/durante envio de pontos de historico_posicoes,
     * respeitando historico_posicoes_sessao_id_fkey sem jamais degradar sessao_id para null.
     */
    private static boolean garantirSessaoNoSupabaseHttpNativo(
        String sId, String vId, String tId, String iniciadoIso, double odoInicialKm
    ) {
        if (sId == null || sId.isEmpty() || "sem_sessao".equals(sId) || vId == null || vId.isEmpty()) {
            return false;
        }
        try {
            URL urlSessao = new URL(supabaseUrl + "/rest/v1/sessoes_viatura?on_conflict=id");
            HttpURLConnection conn = (HttpURLConnection) urlSessao.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(6000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("apikey", supabaseAnonKey);
            conn.setRequestProperty("Authorization", "Bearer " + supabaseAnonKey);
            conn.setRequestProperty("Prefer", "resolution=ignore-duplicates,return=minimal");

            JSONObject rowSess = new JSONObject();
            rowSess.put("id", sId);
            rowSess.put("tenant_id", (tId != null && !tId.isEmpty()) ? tId : "tenant-pmcv");
            rowSess.put("veiculo_id", vId);
            rowSess.put("status_sessao", "ATIVA");
            rowSess.put("iniciado_em", iniciadoIso);
            rowSess.put("hodometro_inicial", odoInicialKm);
            rowSess.put("distancia_gps_m", 0);
            rowSess.put("distancia_obd_m", 0);
            rowSess.put("distancia_final_m", 0);
            rowSess.put("distancia_total_km", 0.0);
            rowSess.put("tempo_movimento_segundos", 0);
            rowSess.put("tempo_parado_segundos", 0);
            rowSess.put("qualidade_medicao", "PADRAO_GPS");

            JSONArray arr = new JSONArray();
            arr.put(rowSess);
            byte[] data = arr.toString().getBytes(StandardCharsets.UTF_8);
            conn.setFixedLengthStreamingMode(data.length);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(data);
                os.flush();
            }

            int code = conn.getResponseCode();
            if (code >= 400) {
                String errBody = lerCorpoErroHttp(conn);
                Log.w(TAG, "[Supabase Nativo] Falha ao garantir sessoes_viatura (" + sId + ") HTTP " + code + ": " + errBody);
            }
            conn.disconnect();
            return (code >= 200 && code < 300) || code == 409;
        } catch (Exception e) {
            Log.d(TAG, "[Supabase Nativo] Erro de rede ao garantir sessoes_viatura: " + e.getMessage());
            return false;
        }
    }

    /**
     * Envia o ponto capturado diretamente para o Supabase REST via HttpURLConnection em background,
     * garantindo transmissão ininterrupta com a tela bloqueada ou suspensão da WebView.
     * Trata HTTP 409 distinguindo duplicidade 23505 (SYNCED) de FK 23503 (garante sessão e reenvia).
     */
    private void despacharPontoHttpNativo(
        String pontoUuid, String sessaoIdSnap, Location loc, double velKmh, String capturadoIso,
        double distanciaM, double odometroKm, int rpmSnap, boolean ignSnap,
        double tempMotorSnap, double tensaoBateriaSnap
    ) {
        if (veiculoIdAtivo == null || veiculoIdAtivo.isEmpty()) return;

        final String vIdFinal = veiculoIdAtivo;
        final String tIdFinal = tenantIdAtivo != null ? tenantIdAtivo : "tenant-pmcv";
        final String sIdFinal = (sessaoIdSnap != null && !sessaoIdSnap.isEmpty() && !"sem_sessao".equals(sessaoIdSnap)) ? sessaoIdSnap : null;
        final double lat = loc.getLatitude();
        final double lng = loc.getLongitude();
        final double precisao = loc.hasAccuracy() ? loc.getAccuracy() : 10.0;
        final double rumo = loc.hasBearing() ? loc.getBearing() : 0.0;
        final String agoraIso = (capturadoIso != null) ? capturadoIso : new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).format(new Date());

        httpExecutor.execute(() -> {
            boolean envioSucesso = false;
            String erroCapturado = null;
            try {
                // 1. Inserir em 'historico_posicoes' com retry automático em FK 23503 (garante sessão pai antes)
                for (int tentativa = 0; tentativa < 2; tentativa++) {
                    URL urlHistorico = new URL(supabaseUrl + "/rest/v1/historico_posicoes");
                    HttpURLConnection connHist = (HttpURLConnection) urlHistorico.openConnection();
                    connHist.setRequestMethod("POST");
                    connHist.setConnectTimeout(8000);
                    connHist.setReadTimeout(8000);
                    connHist.setDoOutput(true);
                    connHist.setRequestProperty("Content-Type", "application/json");
                    connHist.setRequestProperty("apikey", supabaseAnonKey);
                    connHist.setRequestProperty("Authorization", "Bearer " + supabaseAnonKey);
                    connHist.setRequestProperty("Prefer", "return=minimal");

                    JSONObject rowHist = new JSONObject();
                    rowHist.put("tenant_id", tIdFinal);
                    if (sIdFinal != null) {
                        rowHist.put("sessao_id", sIdFinal);
                    }
                    rowHist.put("veiculo_id", vIdFinal);
                    rowHist.put("latitude", lat);
                    rowHist.put("longitude", lng);
                    rowHist.put("velocidade", velKmh);
                    rowHist.put("rpm", rpmSnap);
                    rowHist.put("ignicao", ignSnap);
                    if (tempMotorSnap > 0) {
                        rowHist.put("temperatura_motor", tempMotorSnap);
                    }
                    if (tensaoBateriaSnap > 0) {
                        rowHist.put("tensao_bateria", tensaoBateriaSnap);
                    }
                    rowHist.put("precisao_gps", precisao);
                    rowHist.put("distancia_percorrida_m", distanciaM);
                    rowHist.put("odometro_km", odometroKm);
                    rowHist.put("evento_tipo", "TRACKING_NATIVO_BACKGROUND");
                    rowHist.put("capturado_em", agoraIso);
                    rowHist.put("criado_em", agoraIso);

                    JSONArray batchArray = new JSONArray();
                    batchArray.put(rowHist);

                    byte[] postData = batchArray.toString().getBytes(StandardCharsets.UTF_8);
                    connHist.setFixedLengthStreamingMode(postData.length);
                    try (OutputStream os = connHist.getOutputStream()) {
                        os.write(postData);
                        os.flush();
                    }

                    int codeHist = connHist.getResponseCode();
                    String corpoErro = (codeHist >= 400) ? lerCorpoErroHttp(connHist) : "";
                    connHist.disconnect();

                    if (codeHist >= 200 && codeHist < 300) {
                        envioSucesso = true;
                        Log.d(TAG, "[Supabase Nativo] Ponto GPS confirmado (" + lat + ", " + lng + ") HTTP " + codeHist);
                        break;
                    } else if (codeHist == 409) {
                        String errLower = corpoErro.toLowerCase(Locale.US);
                        if (errLower.contains("23503") || errLower.contains("sessao_id_fkey") || errLower.contains("foreign key")) {
                            if (tentativa == 0 && sIdFinal != null) {
                                Log.w(TAG, "[Supabase Nativo] FK 23503 para sessao " + sIdFinal + " — garantindo sessoes_viatura e reenviando ponto...");
                                garantirSessaoNoSupabaseHttpNativo(sIdFinal, vIdFinal, tIdFinal, agoraIso, odometroBaseKm);
                                continue;
                            }
                            erroCapturado = "HTTP 409 FK 23503";
                            break;
                        } else {
                            // 23505 (duplicate key / índice único de segundo UTC): ponto já registrado
                            envioSucesso = true;
                            Log.d(TAG, "[Supabase Nativo] Ponto já registrado (409/23505) tratado como SYNCED.");
                            break;
                        }
                    } else {
                        erroCapturado = "HTTP " + codeHist;
                        Log.w(TAG, "[Supabase Nativo] Resposta inesperada ao inserir historico_posicoes: HTTP " + codeHist + " " + corpoErro);
                        break;
                    }
                }

                // 2. Atualizar snapshot da viatura em 'veiculos'
                URL urlVeiculo = new URL(supabaseUrl + "/rest/v1/veiculos?id=eq." + vIdFinal);
                HttpURLConnection connVeic = (HttpURLConnection) urlVeiculo.openConnection();
                connVeic.setRequestMethod("PATCH");
                connVeic.setConnectTimeout(6000);
                connVeic.setReadTimeout(6000);
                connVeic.setDoOutput(true);
                connVeic.setRequestProperty("Content-Type", "application/json");
                connVeic.setRequestProperty("apikey", supabaseAnonKey);
                connVeic.setRequestProperty("Authorization", "Bearer " + supabaseAnonKey);
                connVeic.setRequestProperty("Prefer", "return=minimal");

                String statusOp = velKmh >= 3.5 ? "em_transito" : (ignSnap ? "parado_ligado" : "desligado");
                JSONObject patchVeic = new JSONObject();
                patchVeic.put("ultima_latitude", lat);
                patchVeic.put("ultima_longitude", lng);
                patchVeic.put("ultima_velocidade", velKmh);
                patchVeic.put("ultimo_rumo", rumo);
                patchVeic.put("ultima_ignicao", ignSnap ? 1 : 0);
                patchVeic.put("ultimo_rpm", rpmSnap);
                if (tempMotorSnap > 0) {
                    patchVeic.put("ultima_temperatura_motor", tempMotorSnap);
                }
                if (tensaoBateriaSnap > 0) {
                    patchVeic.put("ultima_tensao_bateria", tensaoBateriaSnap);
                }
                if (ultimoNivelCombustivel > 0) {
                    patchVeic.put("ultimo_nivel_combustivel", ultimoNivelCombustivel);
                }
                patchVeic.put("odometro_km", odometroKm);
                patchVeic.put("odometro_atual_km", odometroKm);
                patchVeic.put("status_operacional", statusOp);
                patchVeic.put("ultima_atualizacao", agoraIso);

                byte[] patchData = patchVeic.toString().getBytes(StandardCharsets.UTF_8);
                connVeic.setFixedLengthStreamingMode(patchData.length);
                try (OutputStream os = connVeic.getOutputStream()) {
                    os.write(patchData);
                    os.flush();
                }

                int codeVeic = connVeic.getResponseCode();
                connVeic.disconnect();
                if (codeVeic >= 200 && codeVeic < 300) {
                    Log.d(TAG, "[Supabase Nativo] Snapshot de viatura atualizado: " + veiculoIdAtivo);
                }
            } catch (Exception e) {
                erroCapturado = e.getMessage();
                Log.d(TAG, "[Supabase Nativo] Zona sem sinal / rede em segundo plano (ponto retido no SQLite local): " + e.getMessage());
            } finally {
                // Atualiza o status do ponto no SQLite local após o resultado real da sincronização
                marcarPontoSincronizadoSqlite(this, pontoUuid, envioSucesso, erroCapturado);
            }
        });
    }

    /**
     * Drena pendentes da fila SQLite nativa quando a conectividade é restabelecida
     */
    private void processarFilaPendentesSqlite() {
        if (veiculoIdAtivo == null || veiculoIdAtivo.isEmpty()) return;
        httpExecutor.execute(() -> {
            SQLiteDatabase db = obterOuCriarBancoLocal();
            if (db == null || !db.isOpen()) return;

            android.database.Cursor cursor = null;
            try {
                // Busca até 10 pontos pendentes mais antigos em ordem estritamente cronológica (capturado_em ASC)
                cursor = db.rawQuery(
                    "SELECT ponto_uuid, sessao_id, veiculo_id, tenant_id, latitude, longitude, velocidade, precisao, rpm, ignicao, temperatura_motor, tensao_bateria, distancia_percorrida_m, odometro_km, capturado_em " +
                    "FROM gps_queue_nativa WHERE sync_status = 'PENDING' ORDER BY capturado_em ASC, id ASC LIMIT 10;",
                    null
                );

                while (cursor != null && cursor.moveToNext()) {
                    String pUuid = cursor.getString(0);
                    String sId = cursor.getString(1);
                    String vId = cursor.getString(2);
                    String tId = cursor.getString(3);
                    double lat = cursor.getDouble(4);
                    double lng = cursor.getDouble(5);
                    double vel = cursor.getDouble(6);
                    double acc = cursor.getDouble(7);
                    int rpm = cursor.getInt(8);
                    boolean ign = cursor.getInt(9) == 1;
                    double tempMotor = cursor.getDouble(10);
                    double tensaoBat = cursor.getDouble(11);
                    double distM = cursor.getDouble(12);
                    double odoKm = cursor.getDouble(13);
                    String capEm = cursor.getString(14);

                    boolean ok = enviarPontoSyncHttpNativo(pUuid, sId, vId, tId, lat, lng, vel, acc, rpm, ign, tempMotor, tensaoBat, distM, odoKm, capEm);
                    if (ok) {
                        marcarPontoSincronizadoSqlite(this, pUuid, true, null);
                    } else {
                        marcarPontoSincronizadoSqlite(this, pUuid, false, "Falha no reenvio");
                        break; // Se falhou a conexão, interrompe a drenagem para aguardar próximo ciclo
                    }
                }
            } catch (Throwable t) {
                Log.w(TAG, "Erro ao processar fila de pendentes SQLite: " + t.getMessage());
            } finally {
                if (cursor != null) {
                    try { cursor.close(); } catch (Throwable ignored) {}
                }
            }
        });
    }

    /**
     * Disparo HTTP síncrono para reprocessamento de lote pendente na thread dedicada httpExecutor
     */
    private boolean enviarPontoSyncHttpNativo(
        String pontoUuid, String sId, String vId, String tId,
        double lat, double lng, double velKmh, double precisao, int rpm, boolean ignicao,
        double tempMotor, double tensaoBateria, double distanciaM, double odometroKm, String agoraIso
    ) {
        try {
            boolean temSessaoValida = (sId != null && !sId.isEmpty() && !"sem_sessao".equals(sId));
            for (int tentativa = 0; tentativa < 2; tentativa++) {
                URL urlHistorico = new URL(supabaseUrl + "/rest/v1/historico_posicoes");
                HttpURLConnection connHist = (HttpURLConnection) urlHistorico.openConnection();
                connHist.setRequestMethod("POST");
                connHist.setConnectTimeout(6000);
                connHist.setReadTimeout(6000);
                connHist.setDoOutput(true);
                connHist.setRequestProperty("Content-Type", "application/json");
                connHist.setRequestProperty("apikey", supabaseAnonKey);
                connHist.setRequestProperty("Authorization", "Bearer " + supabaseAnonKey);
                connHist.setRequestProperty("Prefer", "return=minimal");

                JSONObject rowHist = new JSONObject();
                rowHist.put("tenant_id", tId);
                if (temSessaoValida) {
                    rowHist.put("sessao_id", sId);
                }
                rowHist.put("veiculo_id", vId);
                rowHist.put("latitude", lat);
                rowHist.put("longitude", lng);
                rowHist.put("velocidade", velKmh);
                rowHist.put("rpm", rpm);
                rowHist.put("ignicao", ignicao);
                if (tempMotor > 0) {
                    rowHist.put("temperatura_motor", tempMotor);
                }
                if (tensaoBateria > 0) {
                    rowHist.put("tensao_bateria", tensaoBateria);
                }
                rowHist.put("precisao_gps", precisao);
                rowHist.put("distancia_percorrida_m", distanciaM);
                rowHist.put("odometro_km", odometroKm);
                rowHist.put("evento_tipo", "TRACKING_NATIVO_BACKGROUND");
                rowHist.put("capturado_em", agoraIso);
                rowHist.put("criado_em", agoraIso);

                JSONArray batchArray = new JSONArray();
                batchArray.put(rowHist);

                byte[] postData = batchArray.toString().getBytes(StandardCharsets.UTF_8);
                connHist.setFixedLengthStreamingMode(postData.length);
                try (OutputStream os = connHist.getOutputStream()) {
                    os.write(postData);
                    os.flush();
                }

                int codeHist = connHist.getResponseCode();
                String corpoErro = (codeHist >= 400) ? lerCorpoErroHttp(connHist) : "";
                connHist.disconnect();

                if (codeHist >= 200 && codeHist < 300) {
                    return true;
                }
                if (codeHist == 409) {
                    String errLower = corpoErro.toLowerCase(Locale.US);
                    if (errLower.contains("23503") || errLower.contains("sessao_id_fkey") || errLower.contains("foreign key")) {
                        if (tentativa == 0 && temSessaoValida) {
                            garantirSessaoNoSupabaseHttpNativo(sId, vId, tId, agoraIso, odometroKm);
                            continue;
                        }
                        return false;
                    }
                    // 23505 (duplicate key): já sincronizado
                    return true;
                }
                return false;
            }
            return false;
        } catch (Exception e) {
            return false;
        }
    }

    @Override
    public void onProviderEnabled(String provider) {
        if (rastreando && LocationManager.GPS_PROVIDER.equals(provider)) {
            gpsRegistrado = false;
            registrarGps();
        }
    }

    @Override
    public void onProviderDisabled(String provider) {}

    @Override
    @Deprecated
    public void onStatusChanged(String provider, int status, Bundle extras) {}

    private void emitir(String tipo) {
        NativeEventListener l = listener;
        if (l != null) {
            try {
                l.onNativeEvent(tipo);
            } catch (Exception ignored) {}
        }
    }

    // ---------------------------------------------------------------------
    // Notificação persistente
    // ---------------------------------------------------------------------
    private void iniciarEmPrimeiroPlano() {
        Intent notificationIntent = new Intent(this, MainActivity.class);
        notificationIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pendingIntent = PendingIntent.getActivity(
            this, 0, notificationIntent,
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0
        );

        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Frotas-360: Monitoramento Ativo")
            .setContentText("Rastreamento GPS contínuo e telemetria operacional.")
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setSound(null)
            .build();

        // Conforme contrato estrito do Android 14–16 (targetSdk 36): só inclui cada foregroundServiceType
        // se a respectiva permissão de runtime já estiver concedida, evitando SecurityException fatal.
        try {
            boolean temPermissaoLocalizacao = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                    || ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
            boolean temPermissaoBluetooth = Build.VERSION.SDK_INT < Build.VERSION_CODES.S
                    || ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                int serviceType = 0;
                if (temPermissaoLocalizacao) {
                    serviceType |= ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION;
                }
                if (temPermissaoBluetooth) {
                    serviceType |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE;
                }
                if (serviceType == 0) {
                    Log.w(TAG, "iniciarEmPrimeiroPlano adiado: sem permissão de localização ou Bluetooth no Android 14+. Encerrando serviço com segurança.");
                    stopSelf();
                    return;
                }
                ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, serviceType);
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && temPermissaoLocalizacao) {
                ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            } else {
                ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, 0);
            }
        } catch (Throwable errFgs) {
            Log.e(TAG, "Exceção tratada em iniciarEmPrimeiroPlano (evitando crash do app): " + errFgs.getMessage());
            try {
                stopSelf();
            } catch (Throwable ignored) {}
        }
    }

    private void criarCanalNotificacao() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Frotas-360: Monitoramento Ativo",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Mantém a comunicação Bluetooth e telemetria GPS ativas em segundo plano.");
            channel.setShowBadge(false);
            channel.enableLights(false);
            channel.enableVibration(false);
            channel.setSound(null, null);
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    // ---------------------------------------------------------------------
    // 'Relógio' de Diagnóstico: Eventos de Tela, Energia e Heartbeat em SQLite
    // ---------------------------------------------------------------------
    private void registrarReceiverTelaEEnergia() {
        if (screenAndPowerReceiver != null) return;
        try {
            screenAndPowerReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    if (intent == null || intent.getAction() == null) return;
                    String action = intent.getAction();
                    if (Intent.ACTION_SCREEN_OFF.equals(action)) {
                        gravarBatimentoDiagnostico("SCREEN_OFF");
                    } else if (Intent.ACTION_SCREEN_ON.equals(action)) {
                        gravarBatimentoDiagnostico("SCREEN_ON");
                    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
                            PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED.equals(action)) {
                        gravarBatimentoDiagnostico("DEVICE_IDLE_MODE_CHANGED");
                    }
                }
            };
            IntentFilter filter = new IntentFilter();
            filter.addAction(Intent.ACTION_SCREEN_OFF);
            filter.addAction(Intent.ACTION_SCREEN_ON);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                filter.addAction(PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED);
            }

            // Compatibilidade estrita com Android 14+ (API 34 / TIRAMISU / UPSIDE_DOWN_CAKE)
            // Impede SecurityException por falta de flag RECEIVER_NOT_EXPORTED
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(screenAndPowerReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(screenAndPowerReceiver, filter);
            }
            Log.d(TAG, "BroadcastReceiver de tela e energia registrado com sucesso.");
        } catch (Throwable t) {
            Log.w(TAG, "Falha ao registrar receiver de tela e energia: " + t.getMessage());
        }
    }

    private void desregistrarReceiverTelaEEnergia() {
        if (screenAndPowerReceiver != null) {
            try {
                unregisterReceiver(screenAndPowerReceiver);
            } catch (Throwable ignored) {}
            screenAndPowerReceiver = null;
        }
    }

    private synchronized SQLiteDatabase obterOuCriarBancoLocal() {
        if (localDbInstance != null && localDbInstance.isOpen()) {
            return localDbInstance;
        }
        try {
            File dbFile = getDatabasePath(NOME_BANCO_DIAGNOSTICO);
            if (dbFile.getParentFile() != null && !dbFile.getParentFile().exists()) {
                dbFile.getParentFile().mkdirs();
            }
            localDbInstance = SQLiteDatabase.openOrCreateDatabase(dbFile, null);
            // PRAGMA journal_mode = WAL executado FORA de transação aberta
            try {
                localDbInstance.execSQL("PRAGMA journal_mode = WAL;");
                localDbInstance.execSQL("PRAGMA synchronous = NORMAL;");
            } catch (Throwable pragmaErr) {
                Log.w(TAG, "Aviso ao configurar PRAGMA WAL no SQLite nativo: " + pragmaErr.getMessage());
            }

            localDbInstance.execSQL(
                "CREATE TABLE IF NOT EXISTS diagnostico_heartbeat (" +
                "id INTEGER PRIMARY KEY AUTOINCREMENT," +
                "evento TEXT NOT NULL," +
                "tela_ligada INTEGER NOT NULL," +
                "idle_mode INTEGER NOT NULL," +
                "wakelock_ativo INTEGER NOT NULL," +
                "ultimo_ponto_age_s INTEGER NOT NULL," +
                "provedor_ultimo_ponto TEXT NOT NULL," +
                "contador_falhas_watchdog INTEGER NOT NULL," +
                "sessao_id TEXT," +
                "criado_em TEXT NOT NULL" +
                ");"
            );

            // Tabela persistente de Fila GPS Nativa (ETAPA 1 e 2)
            localDbInstance.execSQL(
                "CREATE TABLE IF NOT EXISTS gps_queue_nativa (" +
                "id INTEGER PRIMARY KEY AUTOINCREMENT," +
                "ponto_uuid TEXT UNIQUE NOT NULL," +
                "sessao_id TEXT NOT NULL," +
                "veiculo_id TEXT NOT NULL," +
                "tenant_id TEXT NOT NULL," +
                "latitude REAL NOT NULL," +
                "longitude REAL NOT NULL," +
                "velocidade REAL NOT NULL," +
                "precisao REAL NOT NULL," +
                "altitude REAL NOT NULL," +
                "rumo REAL NOT NULL," +
                "rpm INTEGER NOT NULL," +
                "ignicao INTEGER NOT NULL," +
                "temperatura_motor REAL NOT NULL DEFAULT 0.0," +
                "tensao_bateria REAL NOT NULL DEFAULT 0.0," +
                "distancia_percorrida_m REAL NOT NULL DEFAULT 0.0," +
                "odometro_km REAL NOT NULL DEFAULT 0.0," +
                "provedor TEXT NOT NULL," +
                "capturado_em TEXT NOT NULL," +
                "veiculo_segundo_utc TEXT," +
                "sync_status TEXT NOT NULL DEFAULT 'PENDING'," +
                "tentativas INTEGER NOT NULL DEFAULT 0," +
                "ultima_tentativa_em TEXT," +
                "ultimo_erro TEXT," +
                "criado_em TEXT NOT NULL" +
                ");"
            );
            // Migração transparente de colunas caso a tabela já exista da Etapa 1
            try {
                localDbInstance.execSQL("ALTER TABLE gps_queue_nativa ADD COLUMN distancia_percorrida_m REAL NOT NULL DEFAULT 0.0;");
            } catch (Throwable ignored) {}
            try {
                localDbInstance.execSQL("ALTER TABLE gps_queue_nativa ADD COLUMN odometro_km REAL NOT NULL DEFAULT 0.0;");
            } catch (Throwable ignored) {}
            try {
                localDbInstance.execSQL("ALTER TABLE gps_queue_nativa ADD COLUMN temperatura_motor REAL NOT NULL DEFAULT 0.0;");
            } catch (Throwable ignored) {}
            try {
                localDbInstance.execSQL("ALTER TABLE gps_queue_nativa ADD COLUMN tensao_bateria REAL NOT NULL DEFAULT 0.0;");
            } catch (Throwable ignored) {}
            try {
                localDbInstance.execSQL("ALTER TABLE gps_queue_nativa ADD COLUMN veiculo_segundo_utc TEXT;");
            } catch (Throwable ignored) {}
            localDbInstance.execSQL("CREATE UNIQUE INDEX IF NOT EXISTS idx_gps_queue_veic_seg ON gps_queue_nativa (veiculo_segundo_utc) WHERE veiculo_segundo_utc IS NOT NULL;");
            localDbInstance.execSQL("CREATE INDEX IF NOT EXISTS idx_gps_queue_sync ON gps_queue_nativa (sync_status, capturado_em);");
            localDbInstance.execSQL("CREATE INDEX IF NOT EXISTS idx_gps_queue_sessao ON gps_queue_nativa (sessao_id);");
            return localDbInstance;
        } catch (Throwable e) {
            Log.w(TAG, "Falha ao abrir SQLite local isolado para diagnósticos (" + NOME_BANCO_DIAGNOSTICO + "): " + e.getMessage());
            return null;
        }
    }

    private synchronized void fecharBancoLocal() {
        if (localDbInstance != null) {
            try {
                if (localDbInstance.isOpen()) {
                    localDbInstance.close();
                }
            } catch (Throwable ignored) {}
            localDbInstance = null;
        }
    }

    public void gravarBatimentoDiagnostico(String evento) {
        httpExecutor.execute(() -> {
            try {
                boolean telaLigada = false;
                boolean idleMode = false;
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT_WATCH) {
                        telaLigada = pm.isInteractive();
                    } else {
                        telaLigada = pm.isScreenOn();
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        idleMode = pm.isDeviceIdleMode();
                    }
                }

                boolean wakeLockAtivo = wakeLock != null && wakeLock.isHeld();
                long agoraMs = SystemClock.elapsedRealtime();
                long ultimoPontoMs = ultimoTimestampGravacaoMs.get();
                long ageS = (ultimoPontoMs > 0) ? ((agoraMs - ultimoPontoMs) / 1000L) : -1L;

                SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
                sdf.setTimeZone(TimeZone.getTimeZone("UTC"));
                String agoraIso = sdf.format(new Date());

                String sessao = sessaoIdAtiva != null ? sessaoIdAtiva : "sem_sessao";
                String provedor = ultimoProvedorGps != null ? ultimoProvedorGps : "nenhum";

                Log.i(TAG, String.format(Locale.US,
                    "[Frotas360_Heartbeat] evento=%s | tela_ligada=%b | idle=%b | wl=%b | age_s=%d | prov=%s | falhas_wd=%d",
                    evento, telaLigada, idleMode, wakeLockAtivo, ageS, provedor, contadorFalhasWatchdogConsecutivas));

                SQLiteDatabase db = obterOuCriarBancoLocal();
                if (db != null && db.isOpen()) {
                    String sql = "INSERT INTO diagnostico_heartbeat (evento, tela_ligada, idle_mode, wakelock_ativo, ultimo_ponto_age_s, provedor_ultimo_ponto, contador_falhas_watchdog, sessao_id, criado_em) " +
                                 "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);";
                    SQLiteStatement stmt = db.compileStatement(sql);
                    stmt.bindString(1, evento);
                    stmt.bindLong(2, telaLigada ? 1 : 0);
                    stmt.bindLong(3, idleMode ? 1 : 0);
                    stmt.bindLong(4, wakeLockAtivo ? 1 : 0);
                    stmt.bindLong(5, ageS);
                    stmt.bindString(6, provedor);
                    stmt.bindLong(7, contadorFalhasWatchdogConsecutivas);
                    stmt.bindString(8, sessao);
                    stmt.bindString(9, agoraIso);
                    stmt.executeInsert();
                    stmt.close();

                    // Mantém apenas os últimos 500 registros para economizar armazenamento
                    db.execSQL("DELETE FROM diagnostico_heartbeat WHERE id NOT IN (SELECT id FROM diagnostico_heartbeat ORDER BY id DESC LIMIT 500);");
                }
            } catch (Throwable e) {
                Log.w(TAG, "Erro ao gravar batimento de diagnóstico no SQLite isolado: " + e.getMessage());
            }
        });
    }

    /** Permite leitura direta dos diagnósticos gravados em formato JSON estruturado */
    public static String obterUltimosDiagnosticosJson(Context context, int limite) {
        JSONArray array = new JSONArray();
        SQLiteDatabase db = null;
        android.database.Cursor cursor = null;
        try {
            File dbFile = context.getDatabasePath(NOME_BANCO_DIAGNOSTICO);
            if (!dbFile.exists()) {
                Log.i(TAG, "obterUltimosDiagnosticosJson: Arquivo " + dbFile.getAbsolutePath() + " ainda não existe.");
                return "[]";
            }

            db = SQLiteDatabase.openDatabase(dbFile.getAbsolutePath(), null, SQLiteDatabase.OPEN_READONLY);
            cursor = db.rawQuery(
                "SELECT id, evento, tela_ligada, idle_mode, wakelock_ativo, ultimo_ponto_age_s, provedor_ultimo_ponto, contador_falhas_watchdog, sessao_id, criado_em " +
                "FROM diagnostico_heartbeat ORDER BY id DESC LIMIT ?",
                new String[]{String.valueOf(limite)}
            );

            while (cursor.moveToNext()) {
                JSONObject obj = new JSONObject();
                obj.put("id", cursor.getInt(0));
                obj.put("evento", cursor.getString(1));
                obj.put("tela_ligada", cursor.getInt(2) == 1);
                obj.put("idle_mode", cursor.getInt(3) == 1);
                obj.put("wakelock_ativo", cursor.getInt(4) == 1);
                obj.put("ultimo_ponto_age_s", cursor.getLong(5));
                obj.put("provedor_ultimo_ponto", cursor.getString(6));
                obj.put("contador_falhas_watchdog", cursor.getInt(7));
                obj.put("sessao_id", cursor.getString(8));
                obj.put("criado_em", cursor.getString(9));
                array.put(obj);
            }
            Log.d(TAG, "obterUltimosDiagnosticosJson lidos com sucesso: " + array.length() + " registros do arquivo " + dbFile.getName());
        } catch (Throwable e) {
            Log.w(TAG, "Erro ao ler diagnósticos em JSON: " + e.getMessage());
        } finally {
            if (cursor != null) {
                try { cursor.close(); } catch (Throwable ignored) {}
            }
            if (db != null) {
                try { db.close(); } catch (Throwable ignored) {}
            }
        }
        return array.toString();
    }
}

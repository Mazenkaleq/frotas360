package com.frotas360.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final String TAG = "Frotas360_MainActivity";
    private static final int PERMISSION_REQUEST_CODE = 1001;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                WebView webView = getBridge().getWebView();
                webView.addJavascriptInterface(new ForegroundServiceInterface(), "NativeForegroundService");
                
                // Configuração essencial para evitar suspensão de timers JS e WebView em segundo plano
                WebSettings settings = webView.getSettings();
                if (settings != null) {
                    settings.setJavaScriptEnabled(true);
                    settings.setDomStorageEnabled(true);
                    settings.setDatabaseEnabled(true);
                    settings.setGeolocationEnabled(true);
                }
            }
        } catch (Throwable errWebView) {
            Log.w(TAG, "Aviso ao configurar WebView no boot: " + errWebView.getMessage());
        }

        // Adia levemente o pedido de permissões em primeiro plano para após o splash/layout inicial,
        // evitando conflito de foco/ciclo de vida no Android 12–16 (targetSdk 36).
        try {
            new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
                try {
                    if (!isFinishing() && !isDestroyed()) {
                        verificarESolicitarPermissoes();
                    }
                } catch (Throwable errPerm) {
                    Log.w(TAG, "Falha não-fatal ao solicitar permissões iniciais: " + errPerm.getMessage());
                }
            }, 900);
        } catch (Throwable ignored) {}
    }

    public class ForegroundServiceInterface {
        @JavascriptInterface
        public void startService() {
            try {
                if (!temPermissaoBasicaForegroundService()) {
                    Log.w(TAG, "startService ignorado: permissões de localização/Bluetooth ainda não concedidas.");
                    return;
                }
                // TrackingForegroundService gerencia diretamente o WakeLock de CPU, amostragem contínua de GPS
                // e sincronização REST com o Supabase sem dependência da WebView suspensa
                Intent trackingIntent = new Intent(MainActivity.this, TrackingForegroundService.class);
                trackingIntent.setAction(TrackingForegroundService.ACTION_START_TRACKING);

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    try {
                        startForegroundService(trackingIntent);
                    } catch (Throwable errTrack) {
                        Log.e(TAG, "Erro tratado ao iniciar TrackingForegroundService: " + errTrack.getMessage());
                    }
                } else {
                    MainActivity.this.startService(trackingIntent);
                }
            } catch (Throwable e) {
                Log.w(TAG, "Exceção tratada em startService: " + e.getMessage());
            }
        }

        @JavascriptInterface
        public void acquireWakeLock() {
            try {
                if (!temPermissaoBasicaForegroundService()) {
                    Log.w(TAG, "acquireWakeLock ignorado: permissões de localização/Bluetooth ainda não concedidas.");
                    return;
                }
                Intent trackingIntent = new Intent(MainActivity.this, TrackingForegroundService.class);
                trackingIntent.setAction(TrackingForegroundService.ACTION_START_TRACKING);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    try {
                        startForegroundService(trackingIntent);
                    } catch (Throwable errTrack) {
                        Log.e(TAG, "Erro tratado ao iniciar TrackingForegroundService no acquireWakeLock: " + errTrack.getMessage());
                    }
                } else {
                    MainActivity.this.startService(trackingIntent);
                }
            } catch (Throwable e) {
                Log.w(TAG, "Exceção tratada em acquireWakeLock: " + e.getMessage());
            }
        }

        @JavascriptInterface
        public void releaseWakeLock() {
            try {
                Intent trackingIntent = new Intent(MainActivity.this, TrackingForegroundService.class);
                trackingIntent.setAction(TrackingForegroundService.ACTION_STOP);
                MainActivity.this.startService(trackingIntent);
            } catch (Exception e) {
                e.printStackTrace();
            }
        }

        @JavascriptInterface
        public boolean isWakeLockHeld() {
            return TrackingForegroundService.isWakeLockAtivo();
        }

        @JavascriptInterface
        public String drainNativeLocations() {
            try {
                return TrackingForegroundService.drenarPontosJson();
            } catch (Exception e) {
                e.printStackTrace();
                return "[]";
            }
        }

        @JavascriptInterface
        public String getTelemetrySnapshot() {
            try {
                return TrackingForegroundService.obterSnapshotTelemetriaJson();
            } catch (Exception e) {
                e.printStackTrace();
                return "{}";
            }
        }

        @JavascriptInterface
        public String getDiagnosticLogs(int limit) {
            try {
                int lim = limit > 0 ? limit : 50;
                String logsNativos = TrackingForegroundService.obterUltimosDiagnosticosJson(MainActivity.this, lim);
                Log.d(TAG, "getDiagnosticLogs chamado pelo JS, registros retornados: " + (logsNativos != null ? logsNativos.length() : 0) + " chars");
                return logsNativos;
            } catch (Exception e) {
                Log.w(TAG, "Falha em getDiagnosticLogs bridge: " + e.getMessage());
                return "[]";
            }
        }

        @JavascriptInterface
        public void setTrackingContext(String veiculoId, String sessaoId, String tenantId, String supabaseUrl, String anonKey) {
            try {
                TrackingForegroundService.configurarContextoRastreamento(veiculoId, sessaoId, tenantId, supabaseUrl, anonKey);
            } catch (Exception e) {
                e.printStackTrace();
            }
        }

        @JavascriptInterface
        public void setTrackingContextWithOdometro(String veiculoId, String sessaoId, String tenantId, String supabaseUrl, String anonKey, double odometroBaseKm) {
            try {
                TrackingForegroundService.configurarContextoRastreamento(veiculoId, sessaoId, tenantId, supabaseUrl, anonKey, odometroBaseKm);
            } catch (Exception e) {
                e.printStackTrace();
            }
        }

        @JavascriptInterface
        public void updateObdTelemetry(int rpm, boolean ignicao) {
            try {
                TrackingForegroundService.atualizarTelemetriaObd(rpm, ignicao);
            } catch (Exception e) {
                e.printStackTrace();
            }
        }

        @JavascriptInterface
        public void updateObdTelemetryFull(int rpm, boolean ignicao, double tempMotor, double tensaoBateria, double velObd, double maf, double nivelCombustivel) {
            try {
                TrackingForegroundService.atualizarTelemetriaObdCompleta(rpm, ignicao, tempMotor, tensaoBateria, velObd, maf, nivelCombustivel);
            } catch (Exception e) {
                e.printStackTrace();
            }
        }

        @JavascriptInterface
        public void playStartBeep() {
            try {
                android.media.ToneGenerator toneGen = new android.media.ToneGenerator(android.media.AudioManager.STREAM_NOTIFICATION, 100);
                toneGen.startTone(android.media.ToneGenerator.TONE_PROP_BEEP, 250);
            } catch (Exception e) {
                e.printStackTrace();
            }
        }

        @JavascriptInterface
        public void playEndBeep() {
            try {
                android.media.ToneGenerator toneGen = new android.media.ToneGenerator(android.media.AudioManager.STREAM_NOTIFICATION, 100);
                toneGen.startTone(android.media.ToneGenerator.TONE_PROP_PROMPT, 350);
            } catch (Exception e) {
                e.printStackTrace();
            }
        }

        @JavascriptInterface
        public void stopService() {
            try {
                Intent trackingIntent = new Intent(MainActivity.this, TrackingForegroundService.class);
                trackingIntent.setAction("STOP_SERVICE");
                try {
                    MainActivity.this.startService(trackingIntent);
                } catch (Exception ignored) {}

                Intent frotasIntent = new Intent(MainActivity.this, FrotasForegroundService.class);
                try {
                    MainActivity.this.stopService(frotasIntent);
                } catch (Exception ignored) {}
            } catch (Exception e) {
                e.printStackTrace();
            }
        }

        @JavascriptInterface
        public boolean isIgnoringBatteryOptimizations() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                return pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
            }
            return true;
        }

        @JavascriptInterface
        public boolean hasBluetoothPermissions() {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    boolean connectOk = ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
                    boolean scanOk = ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED;
                    return connectOk && scanOk;
                }
                return true;
            } catch (Throwable t) {
                return false;
            }
        }

        @JavascriptInterface
        public void requestIgnoreBatteryOptimizations() {
            // Executa sempre na UI thread com proteção completa contra falhas de Intent/OEM
            runOnUiThread(() -> solicitarExclusaoOtimizacaoBateria());
        }
    }

    private boolean temPermissaoBasicaForegroundService() {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                return true;
            }
            boolean locOk = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                    || ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
            boolean btOk = ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
            return locOk || btOk;
        } catch (Throwable t) {
            return false;
        }
    }

    private void solicitarExclusaoOtimizacaoBateria() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                if (isFinishing() || isDestroyed()) {
                    return;
                }
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName())) {
                    Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                    intent.setData(Uri.parse("package:" + getPackageName()));
                    if (intent.resolveActivity(getPackageManager()) != null) {
                        startActivity(intent);
                        return;
                    }
                    Intent fallbackIntent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                    if (fallbackIntent.resolveActivity(getPackageManager()) != null) {
                        startActivity(fallbackIntent);
                    }
                }
            } catch (Throwable e) {
                Log.w(TAG, "Erro tratado ao solicitar exclusão de otimização de bateria: " + e.getMessage());
                try {
                    if (!isFinishing() && !isDestroyed()) {
                        Intent fallbackIntent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                        if (fallbackIntent.resolveActivity(getPackageManager()) != null) {
                            startActivity(fallbackIntent);
                        }
                    }
                } catch (Throwable ignored) {}
            }
        }
    }

    private void verificarESolicitarPermissoes() {
        try {
            List<String> permissionsNeeded = new ArrayList<>();

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                // Android 12+ (API 31+)
                if (ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                    permissionsNeeded.add(Manifest.permission.BLUETOOTH_CONNECT);
                }
                if (ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED) {
                    permissionsNeeded.add(Manifest.permission.BLUETOOTH_SCAN);
                }
            }

            // Localização em primeiro plano e Câmera
            // IMPORTANTE (Android 11+ / targetSdk 36): NUNCA pedir ACCESS_BACKGROUND_LOCATION
            // no mesmo lote de ACCESS_FINE_LOCATION, pois o sistema cancela o diálogo/lote inteiro.
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                permissionsNeeded.add(Manifest.permission.ACCESS_FINE_LOCATION);
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                permissionsNeeded.add(Manifest.permission.ACCESS_COARSE_LOCATION);
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                permissionsNeeded.add(Manifest.permission.CAMERA);
            }

            // Notificações Android 13+ (API 33+)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    permissionsNeeded.add(Manifest.permission.POST_NOTIFICATIONS);
                }
            }

            if (!permissionsNeeded.isEmpty()) {
                ActivityCompat.requestPermissions(this, permissionsNeeded.toArray(new String[0]), PERMISSION_REQUEST_CODE);
            }
        } catch (Throwable t) {
            Log.w(TAG, "Exceção tratada em verificarESolicitarPermissoes: " + t.getMessage());
        }
    }
}

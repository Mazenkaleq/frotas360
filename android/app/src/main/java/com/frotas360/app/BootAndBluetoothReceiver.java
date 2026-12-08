package com.frotas360.app;

import android.Manifest;
import android.bluetooth.BluetoothDevice;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;
import androidx.core.content.ContextCompat;

public class BootAndBluetoothReceiver extends BroadcastReceiver {
    private static final String TAG = "Frotas360_Receiver";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        try {
            String action = intent.getAction();
            Log.d(TAG, "Evento recebido pelo BroadcastReceiver: " + action);

            if (Intent.ACTION_BOOT_COMPLETED.equals(action) ||
                "android.intent.action.QUICKBOOT_POWERON".equals(action) ||
                "com.htc.intent.action.QUICKBOOT_POWERON".equals(action) ||
                Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
                // No Android 12–16 (targetSdk 36), só tenta retomar serviço em background se havia
                // rastreamento ativo E se as permissões obrigatórias já estiverem concedidas.
                SharedPreferences prefs = context.getSharedPreferences(TrackingForegroundService.PREFS_NAME, Context.MODE_PRIVATE);
                boolean trackingAtivo = prefs.getBoolean(TrackingForegroundService.PREF_TRACKING_ATIVO, false);
                if (trackingAtivo && temPermissaoParaForegroundService(context)) {
                    Log.d(TAG, "Retomando TrackingForegroundService após boot/atualização com turno ativo.");
                    iniciarServicoComSeguranca(context);
                } else {
                    Log.d(TAG, "Boot/atualização sem turno ativo ou sem permissões FGS — abertura normal aguardada.");
                }
            } else if (BluetoothDevice.ACTION_ACL_CONNECTED.equals(action)) {
                String deviceName = "Desconhecido";
                try {
                    boolean btOk = Build.VERSION.SDK_INT < Build.VERSION_CODES.S
                            || ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
                    if (btOk) {
                        BluetoothDevice device = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
                        if (device != null && device.getName() != null) {
                            deviceName = device.getName();
                        }
                    }
                } catch (Throwable errBt) {
                    Log.w(TAG, "Sem permissão para ler nome do dispositivo Bluetooth: " + errBt.getMessage());
                }
                Log.d(TAG, "Dispositivo Bluetooth conectado: " + deviceName);

                if (temPermissaoParaForegroundService(context)) {
                    iniciarServicoComSeguranca(context);
                }
            }
        } catch (Throwable t) {
            Log.e(TAG, "Exceção tratada no BootAndBluetoothReceiver: " + t.getMessage());
        }
    }

    private boolean temPermissaoParaForegroundService(Context context) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                return true;
            }
            boolean locOk = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                    || ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
            boolean btOk = ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
            return locOk || btOk;
        } catch (Throwable t) {
            return false;
        }
    }

    private void iniciarServicoComSeguranca(Context context) {
        try {
            Intent serviceIntent = new Intent(context, TrackingForegroundService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(serviceIntent);
            } else {
                context.startService(serviceIntent);
            }
            Log.d(TAG, "TrackingForegroundService disparado pelo BootAndBluetoothReceiver.");
        } catch (Throwable e) {
            Log.w(TAG, "Falha não-fatal ao iniciar TrackingForegroundService em background: " + e.getMessage());
        }
    }
}

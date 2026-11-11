package com.frotas360.app;

import android.bluetooth.BluetoothDevice;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.util.Log;

public class BootAndBluetoothReceiver extends BroadcastReceiver {
    private static final String TAG = "Frotas360_Receiver";

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        Log.d(TAG, "Evento recebido pelo BroadcastReceiver: " + action);

        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || 
            "android.intent.action.QUICKBOOT_POWERON".equals(action) ||
            "com.htc.intent.action.QUICKBOOT_POWERON".equals(action) ||
            Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            Log.d(TAG, "Android inicializado ou pacote atualizado. Acordando o serviço Frotas 360...");
            iniciarServicoEApp(context);
        } else if (BluetoothDevice.ACTION_ACL_CONNECTED.equals(action)) {
            BluetoothDevice device = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
            String deviceName = (device != null) ? device.getName() : "Desconhecido";
            Log.d(TAG, "Dispositivo Bluetooth conectado: " + deviceName);
            
            // Acorda o app se qualquer dispositivo ou scanner OBD for conectado
            iniciarServicoEApp(context);
        }
    }

    private void iniciarServicoEApp(Context context) {
        try {
            // 1. Inicia o serviço em primeiro plano imediatamente para garantir o processamento
            Intent serviceIntent = new Intent(context, TrackingForegroundService.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(serviceIntent);
            } else {
                context.startService(serviceIntent);
            }
            Log.d(TAG, "TrackingForegroundService disparado pelo BootAndBluetoothReceiver.");
        } catch (Exception e) {
            Log.e(TAG, "Erro ao iniciar TrackingForegroundService no boot: " + e.getMessage());
        }

        try {
            // 2. Abre a Activity principal do app para inicializar WebView e comunicação BLE/Supabase
            Intent launchIntent = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
            if (launchIntent != null) {
                launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
                context.startActivity(launchIntent);
                Log.d(TAG, "MainActivity do Frotas 360 chamada com sucesso.");
            }
        } catch (Exception e) {
            Log.e(TAG, "Erro ao iniciar aplicação em background: " + e.getMessage());
        }
    }
}


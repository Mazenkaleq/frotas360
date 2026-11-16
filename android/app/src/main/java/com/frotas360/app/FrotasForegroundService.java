package com.frotas360.app;

/**
 * Alias de compatibilidade para TrackingForegroundService.
 * Garante que invocações explícitas a FrotasForegroundService iniciem o mesmo serviço
 * nativo de rastreamento de localização e wakelock em primeiro plano.
 */
public class FrotasForegroundService extends TrackingForegroundService {
}


# PPA-HOTFIX-005 — Presencia Wi-Fi y Tiempo Efectivo de Respuesta

## 1. Diagnóstico: Verificación Wi-Fi

### Causas identificadas

1. **Ausencia de verificación/emisión inmediata al ingresar**: `PresenceRefresher` solo estaba montado en `/play/setup` y en el montaje inicial únicamente consultaba `GET /api/v1/presence/status` en lugar de emitir la cookie de presencia con `POST /api/v1/presence/refresh`.
2. **Expiración durante gameplay**: La cookie `pb_venue_presence` tiene un TTL de 90 segundos, pero `/play` no montaba `PresenceRefresher`. Al avanzar en los 3 ciclos, la cookie vencía y ante cualquier micro-cambio de red o fallback celular el servidor respondía `403 PRESENCE_REQUIRED`.
3. **Direcciones IPv4-mapeadas en IPv6 (`::ffff:x.x.x.x`)**: `isIpAllowed` no normalizaba el prefijo `::ffff:` en conexiones dual-stack de Nginx.
4. **Falta de recuperación ante reconexión o cambio de pestaña**: Al ir a Ajustes para conectarse al Wi-Fi `"Punto Burger"` y volver al navegador, no se disparaba un refresco automático (`online`, `visibilitychange`, `focus`) ni reintentos ante errores transitorios.

### Alternativa robusta si el ISP cambia IPs dinámicamente

Las IPs públicas actuales (`186.0.248.37` y `186.0.248.60`) pueden variar si el proveedor realiza rotación dinámica o utiliza CGNAT/IPv6. No se deben ampliar rangos de IP arbitrariamente ni deshabilitar `enforce`.

Si el cambio de IP del ISP se vuelve estructural:

1. **Portal Cautivo / Beacon Local en el Router del Local**:
   - Configurar un microservicio o endpoint en el router/AP del local (ej. MikroTik / OpenWrt) o un script ligero en la red LAN que consulte la IP pública saliente real del local cada 60 segundos y actualice un webhook firmado hacia `/api/v1/internal/venue-ip` (o un registro en PostgreSQL `venues.allowed_ips`) autenticado con HMAC.
2. **Alternativa con Token de Red Local (LAN-only QR / Captive Token)**:
   - Un servidor local ligero en la LAN de Punto Burger (accesible únicamente por DNS interno `wifi.puntoburger.local`) emite un token firmado de corta duración tras verificar conexión LAN, eliminando por completo la dependencia de la IP pública WAN del proveedor.

## 2. Diagnóstico: Temporizador de Preguntas

### Causa identificada

`startGame` y `advanceGame` fijaban `presentedAt` y `expiresAt` dentro de la transacción de base de datos antes de finalizar las consultas/escrituras y antes de que la respuesta HTTP llegara y se renderizara en el dispositivo del jugador, consumiendo entre 1 y 5 segundos de los 20 segundos disponibles.

### Protocolo implementado (Preparación + Activación Sincronizada)

1. **Fase 1 — Preparación (`startGame` / `advanceGame` con `deferActivation: true`)**:
   - Completa todas las validaciones y escrituras de estado en PostgreSQL sin iniciar `presentedAt` ni `expiresAt` (`null`) y **sin revelar** el enunciado ni opciones (`question: null`, `pendingActivation: true`).
2. **Fase 2 — Activación (`POST /api/v1/games/activate` -> `activateQuestion`)**:
   - Se ejecuta inmediatamente cuando el cliente está listo para mostrar la pregunta.
   - Si `presentedAt === null`, fija `presentedAt = now` y `expiresAt = now + 20_000ms` en el servidor y entrega la pregunta junto con `serverNow`.
   - Si la pregunta ya había sido activada (recarga de página o reintento), retorna `alreadyActivated: true` preservando el `expiresAt` original sin reiniciar ni extender el reloj.

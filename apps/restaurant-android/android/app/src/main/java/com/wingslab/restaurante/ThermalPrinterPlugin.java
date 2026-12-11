package com.wingslab.restaurante;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.os.Build;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.OutputStream;
import java.nio.charset.Charset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/**
 * Impresión directa en impresoras térmicas Bluetooth clásicas compatibles con
 * ESC/POS (el estándar de facto en equipos de 58/80 mm: Xprinter, Epson TM,
 * Star, Goojprt, Zjiang, Bixolon, etc.).
 *
 * Se usa el perfil SPP (Serial Port Profile) del dispositivo YA EMPAREJADO en
 * Android; no se hace descubrimiento ni se piden credenciales. El permiso
 * BLUETOOTH_CONNECT solo existe desde Android 12 (API 31).
 *
 * Limitaciones deliberadas:
 * - Los dispositivos solo-BLE no exponen SPP y se excluyen del listado.
 * - No hay confirmación del papel: si el envío falla a medias, jamás se
 *   reintenta solo para no duplicar comandas.
 */
@CapacitorPlugin(
    name = "ThermalPrinter",
    permissions = {
        @Permission(alias = "bluetooth", strings = { Manifest.permission.BLUETOOTH_CONNECT })
    }
)
public class ThermalPrinterPlugin extends Plugin {
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805f9b34fb");
    private static final int MAX_TEXT_LENGTH = 60_000;
    private static final int CHUNK_SIZE = 512;
    private static final long IO_TIMEOUT_SECONDS = 15;

    private final ExecutorService queue = Executors.newSingleThreadExecutor();
    private final ScheduledExecutorService watchdog = Executors.newSingleThreadScheduledExecutor();

    /**
     * CP850 (página de códigos que se selecciona con ESC t 2) cubre los acentos
     * del español. Se resuelve con alias porque algunos fabricantes de ROM solo
     * registran uno de los nombres.
     */
    private static final Charset PRINTER_CHARSET = resolvePrinterCharset();

    private static Charset resolvePrinterCharset() {
        for (String name : new String[] { "IBM850", "CP850", "ISO-8859-1" }) {
            try {
                return Charset.forName(name);
            } catch (Exception ignored) {
                // Se prueba el siguiente alias.
            }
        }
        return Charset.forName("UTF-8");
    }

    private boolean needsRuntimePermission() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S;
    }

    @PluginMethod
    public void listPaired(PluginCall call) {
        if (needsRuntimePermission() && getPermissionState("bluetooth") != PermissionState.GRANTED) {
            requestPermissionForAlias("bluetooth", call, "onBluetoothPermission");
            return;
        }
        respondWithDevices(call);
    }

    @PermissionCallback
    private void onBluetoothPermission(PluginCall call) {
        if (getPermissionState("bluetooth") != PermissionState.GRANTED) {
            call.reject("Android no concedió el permiso de Bluetooth. Actívalo en Ajustes de la app.", "PERMISSION_DENIED");
            return;
        }
        respondWithDevices(call);
    }

    private void respondWithDevices(PluginCall call) {
        BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
        if (adapter == null) {
            call.reject("Este dispositivo no tiene Bluetooth.", "NO_BLUETOOTH");
            return;
        }
        if (!adapter.isEnabled()) {
            JSObject result = new JSObject();
            result.put("enabled", false);
            result.put("devices", new JSArray());
            call.resolve(result);
            return;
        }
        try {
            Set<BluetoothDevice> bonded = adapter.getBondedDevices();
            List<BluetoothDevice> candidates = new ArrayList<>();
            for (BluetoothDevice device : bonded) {
                // Un equipo solo-BLE no habla SPP; los duales sí.
                if (device.getType() == BluetoothDevice.DEVICE_TYPE_LE) continue;
                candidates.add(device);
            }
            candidates.sort(Comparator.comparing(device -> {
                String name = device.getName();
                return name == null ? "" : name.toLowerCase();
            }));

            JSArray devices = new JSArray();
            for (BluetoothDevice device : candidates) {
                String name = device.getName();
                JSObject item = new JSObject();
                item.put("name", name == null || name.trim().isEmpty() ? "Impresora Bluetooth" : name);
                item.put("address", device.getAddress());
                devices.put(item);
            }

            JSObject result = new JSObject();
            result.put("enabled", true);
            result.put("devices", devices);
            call.resolve(result);
        } catch (SecurityException e) {
            call.reject("Android bloqueó la lectura de dispositivos Bluetooth.", "PERMISSION_DENIED");
        }
    }

    @PermissionCallback
    private void onPrintPermission(PluginCall call) {
        if (getPermissionState("bluetooth") != PermissionState.GRANTED) {
            call.reject("Concede el permiso de Bluetooth desde Ajustes y vuelve a intentar.", "PERMISSION_DENIED");
            return;
        }
        // El PluginCall conserva address/text: se reintenta la impresión ya con permiso.
        printText(call);
    }

    @PluginMethod
    public void printText(PluginCall call) {
        String address = call.getString("address");
        String text = call.getString("text");

        if (address == null || !BluetoothAdapter.checkBluetoothAddress(address)) {
            call.reject("Dirección de impresora inválida.", "INVALID_ADDRESS");
            return;
        }
        if (text == null || text.isEmpty()) {
            call.reject("La comanda está vacía.", "EMPTY_TICKET");
            return;
        }
        if (text.length() > MAX_TEXT_LENGTH) {
            call.reject("La comanda es demasiado grande para la impresora.", "TICKET_TOO_LARGE");
            return;
        }
        if (needsRuntimePermission() && getPermissionState("bluetooth") != PermissionState.GRANTED) {
            requestPermissionForAlias("bluetooth", call, "onPrintPermission");
            return;
        }

        final String safeText = sanitize(text);
        queue.execute(() -> {
            BluetoothSocket socket = null;
            ScheduledFuture<?> deadline = null;
            try {
                BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
                if (adapter == null) {
                    call.reject("Este dispositivo no tiene Bluetooth.", "NO_BLUETOOTH");
                    return;
                }
                if (!adapter.isEnabled()) {
                    call.reject("Activa Bluetooth en el teléfono.", "BLUETOOTH_DISABLED");
                    return;
                }
                BluetoothDevice device = adapter.getRemoteDevice(address);
                if (device.getBondState() != BluetoothDevice.BOND_BONDED) {
                    call.reject("Empareja la impresora en Ajustes de Android antes de imprimir.", "NOT_PAIRED");
                    return;
                }

                socket = device.createRfcommSocketToServiceRecord(SPP_UUID);
                final BluetoothSocket activeSocket = socket;
                deadline = watchdog.schedule(() -> {
                    try { activeSocket.close(); } catch (Exception ignored) { }
                }, IO_TIMEOUT_SECONDS, TimeUnit.SECONDS);

                socket.connect();
                OutputStream out = socket.getOutputStream();

                byte[] bytes = safeText.getBytes(PRINTER_CHARSET);
                for (int offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
                    int length = Math.min(CHUNK_SIZE, bytes.length - offset);
                    out.write(bytes, offset, length);
                    out.flush();
                    // Las térmicas baratas tienen poca memoria de recepción.
                    if (offset + length < bytes.length) Thread.sleep(20);
                }
                out.write(new byte[] { 0x0a, 0x0a, 0x0a });
                out.flush();

                JSObject result = new JSObject();
                result.put("bytes", bytes.length);
                call.resolve(result);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                call.reject("Impresión interrumpida. Verifica el papel antes de reimprimir.", "INTERRUPTED");
            } catch (SecurityException denied) {
                call.reject("Android bloqueó la conexión Bluetooth.", "PERMISSION_DENIED");
            } catch (Exception error) {
                // Un envío pudo quedar parcial: nunca se reintenta automáticamente.
                call.reject("No se pudo enviar a la impresora. Revisa que esté encendida, emparejada y con papel.", "PRINT_FAILED");
            } finally {
                if (deadline != null) deadline.cancel(false);
                if (socket != null) {
                    try { socket.close(); } catch (Exception ignored) { }
                }
            }
        });
    }

    private static final String[] TICKET_COMMANDS = {
        "\033@", "\033t\002", "\033a\000", "\033a\001",
        "\033E\000", "\033E\001", "\033!\000", "\033!\060",
        "\033d\003\035VB\000"
    };

    /** Conserva comandos conocidos completos, incluidos sus argumentos binarios. */
    private static String sanitize(String text) {
        StringBuilder clean = new StringBuilder(text.length());
        for (int i = 0; i < text.length(); i++) {
            char current = text.charAt(i);
            if (current == 0x1b) {
                for (String command : TICKET_COMMANDS) {
                    if (text.startsWith(command, i)) {
                        clean.append(command);
                        i += command.length() - 1;
                        break;
                    }
                }
            } else if (current == '\n') {
                clean.append(current);
            } else if (current >= 0x20 && (current < 0x7f || current >= 0xa0)) {
                clean.append(current);
            }
        }
        return clean.toString();
    }

    @Override
    protected void handleOnDestroy() {
        queue.shutdownNow();
        watchdog.shutdownNow();
        super.handleOnDestroy();
    }
}

package com.musicremote.app;

import android.content.Context;
import android.net.wifi.WifiManager;
import android.util.Log;

import org.json.JSONObject;

import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 局域网自动发现：向 UDP 8099 广播 MUSIC_REMOTE_DISCOVER，
 * PC 端服务会回一个 JSON（service/name/port/version）。
 */
public final class Discovery {

    private static final String TAG = "MusicRemote";
    public static final int PORT = 8099;
    private static final String MAGIC = "MUSIC_REMOTE_DISCOVER";

    public static final class Server {
        public final String host;
        public final int port;
        public final String name;
        public final String version;

        Server(String host, int port, String name, String version) {
            this.host = host;
            this.port = port;
            this.name = name;
            this.version = version;
        }

        public String address() {
            return host + ":" + port;
        }

        public String url() {
            return "http://" + address() + "/";
        }

        public String label() {
            if (name == null || name.isEmpty()) return address();
            return name + " · " + address();
        }
    }

    private Discovery() {
    }

    public static List<Server> scan(Context context, int timeoutMs) {
        Map<String, Server> found = new LinkedHashMap<String, Server>();
        DatagramSocket socket = null;
        try {
            socket = new DatagramSocket();
            socket.setBroadcast(true);

            byte[] payload = MAGIC.getBytes("UTF-8");
            for (InetAddress target : broadcastAddresses(context)) {
                try {
                    socket.send(new DatagramPacket(payload, payload.length, target, PORT));
                } catch (IOException ignored) {
                    // 换下一个广播地址继续
                }
            }

            socket.setSoTimeout(250);
            long deadline = System.currentTimeMillis() + timeoutMs;
            byte[] buffer = new byte[2048];
            while (System.currentTimeMillis() < deadline) {
                DatagramPacket packet = new DatagramPacket(buffer, buffer.length);
                try {
                    socket.receive(packet);
                } catch (SocketTimeoutException te) {
                    continue;
                } catch (IOException ioe) {
                    break;
                }
                String text = new String(packet.getData(), 0, packet.getLength(), "UTF-8");
                Server server = parse(text, packet.getAddress().getHostAddress());
                if (server != null) found.put(server.address(), server);
            }
        } catch (Exception err) {
            Log.w(TAG, "discovery failed: " + err);
        } finally {
            if (socket != null) {
                try {
                    socket.close();
                } catch (Exception ignored) {
                    // ignore
                }
            }
        }
        return new ArrayList<Server>(found.values());
    }

    private static Server parse(String text, String host) {
        try {
            JSONObject json = new JSONObject(text);
            if (!"music-remote".equals(json.optString("service"))) return null;
            int port = json.optInt("port", 8080);
            if (port <= 0 || port > 65535) return null;
            return new Server(host, port, json.optString("name", ""), json.optString("version", ""));
        } catch (Exception err) {
            return null;
        }
    }

    private static Set<InetAddress> broadcastAddresses(Context context) {
        Set<InetAddress> targets = new LinkedHashSet<InetAddress>();
        try {
            targets.add(InetAddress.getByName("255.255.255.255"));
        } catch (Exception ignored) {
            // ignore
        }

        // 各网卡自己的广播地址，比全网广播更可靠
        try {
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            while (interfaces != null && interfaces.hasMoreElements()) {
                NetworkInterface nif = interfaces.nextElement();
                try {
                    if (!nif.isUp() || nif.isLoopback()) continue;
                    for (InterfaceAddress address : nif.getInterfaceAddresses()) {
                        InetAddress broadcast = address.getBroadcast();
                        if (broadcast != null) targets.add(broadcast);
                    }
                } catch (Exception ignored) {
                    // 跳过这块网卡
                }
            }
        } catch (Exception ignored) {
            // ignore
        }

        // 由 IP + 掩码推算的广播地址，兜底
        try {
            WifiManager wifi = (WifiManager) context.getApplicationContext()
                    .getSystemService(Context.WIFI_SERVICE);
            if (wifi != null && wifi.getDhcpInfo() != null) {
                int ip = wifi.getDhcpInfo().ipAddress;
                int mask = wifi.getDhcpInfo().netmask;
                if (ip != 0 && mask != 0) {
                    int broadcast = ip | ~mask;
                    byte[] bytes = new byte[]{
                            (byte) (broadcast & 0xFF),
                            (byte) ((broadcast >> 8) & 0xFF),
                            (byte) ((broadcast >> 16) & 0xFF),
                            (byte) ((broadcast >> 24) & 0xFF)
                    };
                    targets.add(InetAddress.getByAddress(bytes));
                }
            }
        } catch (Exception ignored) {
            // ignore
        }

        return targets;
    }

    public static List<Server> scanOnce(Context context) {
        List<Server> list = scan(context, 2500);
        if (list == null) return Collections.emptyList();
        return list;
    }
}

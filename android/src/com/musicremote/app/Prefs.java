package com.musicremote.app;

import android.content.Context;
import android.content.SharedPreferences;

/** 保存上次连接的电脑地址。 */
public final class Prefs {

    private static final String FILE = "musicremote";
    private static final String KEY_SERVER = "server";
    private static final String DEFAULT_PORT = ":8080";

    private Prefs() {
    }

    private static SharedPreferences sp(Context context) {
        return context.getApplicationContext()
                .getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }

    public static String getServer(Context context) {
        return sp(context).getString(KEY_SERVER, "");
    }

    public static void setServer(Context context, String value) {
        sp(context).edit().putString(KEY_SERVER, value).apply();
    }

    /** 把用户输入整理成 host:port 形式，格式不对返回 null。 */
    public static String normalize(String input) {
        if (input == null) return null;
        String text = input.trim();
        if (text.isEmpty()) return null;
        if (text.startsWith("http://")) text = text.substring(7);
        if (text.startsWith("https://")) text = text.substring(8);
        int slash = text.indexOf('/');
        if (slash >= 0) text = text.substring(0, slash);
        if (text.isEmpty()) return null;

        if (text.indexOf(':') < 0) text = text + DEFAULT_PORT;

        int colon = text.lastIndexOf(':');
        String host = text.substring(0, colon);
        String portText = text.substring(colon + 1);
        if (host.isEmpty() || portText.isEmpty()) return null;
        for (int i = 0; i < host.length(); i++) {
            char c = host.charAt(i);
            boolean ok = (c >= '0' && c <= '9') || c == '.' || c == '-' || (c >= 'a' && c <= 'z')
                    || (c >= 'A' && c <= 'Z');
            if (!ok) return null;
        }
        int port;
        try {
            port = Integer.parseInt(portText);
        } catch (NumberFormatException e) {
            return null;
        }
        if (port <= 0 || port > 65535) return null;
        return host + ":" + port;
    }

    public static String baseUrl(String server) {
        if (server == null || server.isEmpty()) return null;
        return "http://" + server + "/";
    }
}

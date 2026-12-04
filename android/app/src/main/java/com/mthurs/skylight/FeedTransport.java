package com.mthurs.skylight;

import android.net.Uri;
import android.os.SystemClock;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

import javax.net.ssl.HttpsURLConnection;

final class FeedTransport {
    static final String PATH = "/skylight-network";
    private static final int MAX_BYTES = 4 * 1024 * 1024;

    private FeedTransport() {}

    // Invoked by WebViewClient.shouldInterceptRequest, off the UI thread.
    static WebResourceResponse handle(Uri request, String method) {
        if (!"GET".equals(method)) return problem(405, "Method Not Allowed");
        if (!request.getQueryParameterNames().equals(java.util.Collections.singleton("url"))
                || request.getQueryParameters("url").size() != 1) return problem(400, "Bad Request");
        URI target = FeedPolicy.approved(request.getQueryParameter("url"));
        if (target == null) return problem(403, "Forbidden");

        HttpsURLConnection connection = null;
        try {
            long deadline = SystemClock.elapsedRealtime() + 16000L;
            connection = (HttpsURLConnection) target.toURL().openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(6000);
            connection.setReadTimeout(8000);
            connection.setUseCaches(false);
            connection.setRequestProperty("User-Agent", "SkylightAndroid/0.1");
            boolean tle = "celestrak.org".equals(target.getHost());
            connection.setRequestProperty("Accept", tle ? "text/plain" : "application/json");
            int status = connection.getResponseCode();
            if (status == 429 || status == 503) {
                Map<String, String> headers = noCache();
                String retry = connection.getHeaderField("Retry-After");
                if (retry != null && retry.length() <= 96
                        && retry.matches("[A-Za-z0-9:, +\\-]+")) headers.put("Retry-After", retry);
                return response(status, status == 429 ? "Too Many Requests" : "Service Unavailable",
                        "text/plain", headers, new byte[0]);
            }
            if (status == 401) return problem(401, "Unauthorized");
            if (status == 403) return problem(403, "Forbidden");
            if (status == 404) return problem(404, "Not Found");
            if (status != 200) return problem(502, "Bad Gateway");
            if (connection.getContentLengthLong() > MAX_BYTES) return problem(502, "Bad Gateway");
            try (InputStream body = connection.getInputStream()) {
                byte[] bytes = readBounded(body, deadline);
                return response(200, "OK", tle ? "text/plain" : "application/json", noCache(), bytes);
            }
        } catch (IOException | SecurityException ex) {
            // Web code owns retry and status; don't expose network exception details to the renderer.
            return problem(503, "Service Unavailable");
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static byte[] readBounded(InputStream body, long deadline) throws IOException {
        ByteArrayOutputStream result = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int read;
        while ((read = body.read(buffer)) != -1) {
            if (read > MAX_BYTES - result.size() || SystemClock.elapsedRealtime() > deadline)
                throw new IOException("Feed exceeds bounds");
            result.write(buffer, 0, read);
        }
        return result.toByteArray();
    }

    private static Map<String, String> noCache() {
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-store");
        headers.put("X-Content-Type-Options", "nosniff");
        return headers;
    }

    static WebResourceResponse problem(int status, String reason) {
        return response(status, reason, "text/plain", noCache(), reason.getBytes(StandardCharsets.UTF_8));
    }

    private static WebResourceResponse response(int status, String reason, String type,
                                                Map<String, String> headers, byte[] bytes) {
        return new WebResourceResponse(type, "UTF-8", status, reason, headers,
                new ByteArrayInputStream(bytes));
    }
}

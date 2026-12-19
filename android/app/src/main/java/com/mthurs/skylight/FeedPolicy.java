package com.mthurs.skylight;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Exact Internet capabilities of the bundled display. No general-purpose proxy. */
final class FeedPolicy {
    private static final Pattern ADSB = Pattern.compile(
            "/api/v3/lat/(-?\\d{1,3}(?:\\.\\d{1,8})?)/lon/(-?\\d{1,3}(?:\\.\\d{1,8})?)/dist/([1-9]\\d{0,2})");
    private static final Pattern REGISTRATION = Pattern.compile("/api/v2/registration/[A-Z0-9][A-Z0-9-]{0,14}[A-Z0-9]");
    private static final Pattern ADSB_CALLSIGN = Pattern.compile("/api/v2/callsign/[A-Z0-9]{3,8}");
    private static final Pattern CALLSIGN = Pattern.compile("/v0/callsign/[A-Z0-9]{3,8}");

    private FeedPolicy() {}

    static URI approved(String input) {
        if (input == null || input.length() > 512) return null;
        final URI uri;
        try {
            uri = new URI(input);
        } catch (URISyntaxException ignored) {
            return null;
        }
        if (!"https".equals(uri.getScheme()) || uri.getPort() != -1
                || uri.getRawUserInfo() != null || uri.getRawFragment() != null) return null;
        String host = uri.getHost();
        String path = uri.getRawPath();
        String query = uri.getRawQuery();
        // Reject non-canonical authorities such as "hostname:" (empty explicit port).
        if (host == null || !host.equals(uri.getRawAuthority()) || path == null) return null;
        if ("opendata.adsb.fi".equals(host) && query == null) {
            if (REGISTRATION.matcher(path).matches() || ADSB_CALLSIGN.matcher(path).matches()) return uri;
            Matcher m = ADSB.matcher(path);
            if (m.matches() && Math.abs(Double.parseDouble(m.group(1))) <= 90
                    && Math.abs(Double.parseDouble(m.group(2))) <= 180
                    && Integer.parseInt(m.group(3)) <= 250) return uri;
        }
        if ("api.adsbdb.com".equals(host) && query == null && CALLSIGN.matcher(path).matches()) return uri;
        if ("celestrak.org".equals(host) && "/NORAD/elements/gp.php".equals(path)
                && ("CATNR=25544&FORMAT=TLE".equals(query)
                    || "GROUP=stations&FORMAT=tle".equals(query))) return uri;
        return null;
    }
}

package com.mthurs.skylight;

import org.junit.Test;

import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

public class FeedPolicyTest {
    @Test public void allowsOnlyTheSupportedFeedRoutes() {
        String fi = "https://opendata.adsb.fi/api/v3/lat/";
        for (String url : new String[]{
                "https://opendata.adsb.fi/api/v2/registration/N123AB",
                "https://opendata.adsb.fi/api/v2/callsign/UPS5195",
                "https://opendata.adsb.fi/api/v2/registration/C-FABC",
                fi + "40.123456/lon/-76.1/dist/42", fi + "-90/lon/180/dist/250",
                "https://api.adsbdb.com/v0/callsign/AAL10",
                "https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=TLE",
                "https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=tle"
        }) assertNotNull(url, FeedPolicy.approved(url));

        for (String url : new String[]{
                "https://opendata.adsb.fi/api/v2/registration/N123/other",
                "https://opendata.adsb.fi/api/v2/callsign/UPS5195,UPS5196",
                "https://opendata.adsb.fi/api/v2/callsign/UPS5195?x=1",
                "https://opendata.adsb.fi/api/v2/registration/N123?x=1",
                "https://opendata.adsb.fi/api/v2/registration/N%2F123",
                fi + "-90.00001/lon/0/dist/5", fi + "0/lon/0/dist/251", fi + "0/lon/0/dist/0",
                fi + "0/lon/0/dist/5?x=1", "http://api.adsbdb.com/v0/callsign/AAL10",
                "https://user@api.adsbdb.com/v0/callsign/AAL10",
                "https://api.adsbdb.com:/v0/callsign/AAL10",
                "https://api.adsbdb.com:443/v0/callsign/AAL10",
                "https://api.adsbdb.com.evil.test/v0/callsign/AAL10",
                "https://api.adsbdb.com/v0/callsign/%41AL10",
                "https://api.adsbdb.com/v0/callsign/AAL10#hash",
                "https://celestrak.org/NORAD/elements/gp.php?FORMAT=TLE&CATNR=25544",
                "https://127.0.0.1/v0/callsign/AAL"
        }) assertNull(url, FeedPolicy.approved(url));
    }
}

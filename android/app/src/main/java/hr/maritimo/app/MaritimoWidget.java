package hr.maritimo.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Calendar;
import java.util.Locale;
import java.util.TimeZone;

public class MaritimoWidget extends AppWidgetProvider {

    private static final double DEFAULT_LAT = 43.51;
    private static final double DEFAULT_LON = 16.44;
    private static final String DEFAULT_NAME = "Split";

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateWidget(context, appWidgetManager, appWidgetId);
        }
    }

    private void updateWidget(Context context, AppWidgetManager appWidgetManager, int appWidgetId) {
        // Show loading state immediately
        RemoteViews loading = new RemoteViews(context.getPackageName(), R.layout.widget_maritimo);
        loading.setTextViewText(R.id.widget_status, "...");
        loading.setTextViewText(R.id.widget_location, DEFAULT_NAME);
        PendingIntent pendingIntent = PendingIntent.getActivity(context, 0,
                new Intent(context, MainActivity.class),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        loading.setOnClickPendingIntent(R.id.widget_root, pendingIntent);
        appWidgetManager.updateAppWidget(appWidgetId, loading);

        // Use goAsync so Android keeps the process alive during the network call
        final BroadcastReceiver.PendingResult pendingResult = goAsync();

        new Thread(() -> {
            try {
                SharedPreferences prefs = context.getSharedPreferences("maritimo_widget", Context.MODE_PRIVATE);
                double lat = Double.longBitsToDouble(prefs.getLong("lat", Double.doubleToLongBits(DEFAULT_LAT)));
                double lon = Double.longBitsToDouble(prefs.getLong("lon", Double.doubleToLongBits(DEFAULT_LON)));
                String locName = prefs.getString("name", DEFAULT_NAME);

                String weatherUrl = "https://api.open-meteo.com/v1/forecast?latitude=" + lat
                        + "&longitude=" + lon
                        + "&current=wind_speed_10m,wind_gusts_10m,wind_direction_10m,precipitation"
                        + "&hourly=wind_speed_10m,wind_gusts_10m,precipitation"
                        + "&wind_speed_unit=kn&timezone=Europe%2FZagreb&forecast_days=1";
                String marineUrl = "https://marine-api.open-meteo.com/v1/marine?latitude=" + lat
                        + "&longitude=" + lon
                        + "&current=wave_height"
                        + "&hourly=wave_height"
                        + "&timezone=Europe%2FZagreb&forecast_days=1";

                JSONObject weather = fetchJson(weatherUrl);
                JSONObject marine = fetchJson(marineUrl);

                RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_maritimo);
                views.setOnClickPendingIntent(R.id.widget_root, pendingIntent);

                if (weather == null || !weather.has("current")) {
                    views.setTextViewText(R.id.widget_status, "Offline");
                    views.setInt(R.id.widget_status, "setBackgroundResource", R.drawable.status_bg_amber);
                    views.setTextViewText(R.id.widget_location, locName);
                    appWidgetManager.updateAppWidget(appWidgetId, views);
                    return;
                }

                JSONObject current = weather.getJSONObject("current");
                double windKn = current.optDouble("wind_speed_10m", 0);
                double gustKn = current.optDouble("wind_gusts_10m", 0);
                double rain = current.optDouble("precipitation", 0);
                double waveM = 0;
                if (marine != null && marine.has("current")) {
                    waveM = marine.getJSONObject("current").optDouble("wave_height", 0);
                }

                String statusText;
                int statusBg;
                if (windKn >= 17 || gustKn >= 25 || waveM >= 1.25) {
                    statusText = "Nepovoljno";
                    statusBg = R.drawable.status_bg_red;
                } else if (windKn >= 11 || gustKn >= 18 || waveM >= 0.6) {
                    statusText = "Oprez";
                    statusBg = R.drawable.status_bg_amber;
                } else {
                    statusText = "Povoljno";
                    statusBg = R.drawable.status_bg_green;
                }

                views.setTextViewText(R.id.widget_status, statusText);
                views.setInt(R.id.widget_status, "setBackgroundResource", statusBg);
                views.setTextViewText(R.id.widget_location, locName);
                views.setTextViewText(R.id.widget_waves, String.format(Locale.US, "%.1f m", waveM));
                views.setTextViewText(R.id.widget_rain, String.format(Locale.US, "%.0f mm", rain));

                JSONArray hourlyWind = weather.getJSONObject("hourly").getJSONArray("wind_speed_10m");

                Calendar cal = Calendar.getInstance(TimeZone.getTimeZone("Europe/Zagreb"));
                int currentHour = cal.get(Calendar.HOUR_OF_DAY);

                int[] hIds = {R.id.widget_h0, R.id.widget_h1, R.id.widget_h2, R.id.widget_h3,
                        R.id.widget_h4, R.id.widget_h5, R.id.widget_h6, R.id.widget_h7};
                int[] tIds = {R.id.widget_t0, R.id.widget_t1, R.id.widget_t2, R.id.widget_t3,
                        R.id.widget_t4, R.id.widget_t5, R.id.widget_t6, R.id.widget_t7};

                for (int i = 0; i < 8; i++) {
                    int hourIdx = currentHour + i;
                    if (hourIdx < hourlyWind.length()) {
                        int w = (int) Math.round(hourlyWind.getDouble(hourIdx));
                        views.setTextViewText(hIds[i], w + "");
                        views.setTextViewText(tIds[i], String.format(Locale.US, "%02dh", hourIdx % 24));
                        views.setInt(hIds[i], "setBackgroundColor", windColor(w));
                        views.setTextColor(hIds[i], windTextColor(w));
                    } else {
                        views.setTextViewText(hIds[i], "-");
                        views.setTextViewText(tIds[i], "");
                    }
                }

                appWidgetManager.updateAppWidget(appWidgetId, views);

            } catch (Exception e) {
                e.printStackTrace();
                RemoteViews err = new RemoteViews(context.getPackageName(), R.layout.widget_maritimo);
                err.setOnClickPendingIntent(R.id.widget_root, pendingIntent);
                err.setTextViewText(R.id.widget_status, "Offline");
                err.setInt(R.id.widget_status, "setBackgroundResource", R.drawable.status_bg_amber);
                err.setTextViewText(R.id.widget_location, DEFAULT_NAME);
                appWidgetManager.updateAppWidget(appWidgetId, err);
            } finally {
                if (pendingResult != null) {
                    pendingResult.finish();
                }
            }
        }).start();
    }

    private static int windColor(int kn) {
        if (kn < 2)  return Color.parseColor("#e1f5fe");
        if (kn < 5)  return Color.parseColor("#b2ebf2");
        if (kn < 8)  return Color.parseColor("#80cbc4");
        if (kn < 12) return Color.parseColor("#a5d6a7");
        if (kn < 16) return Color.parseColor("#fff176");
        if (kn < 20) return Color.parseColor("#ffb74d");
        if (kn < 25) return Color.parseColor("#ff8a65");
        if (kn < 30) return Color.parseColor("#ef5350");
        return Color.parseColor("#ab47bc");
    }

    private static int windTextColor(int kn) {
        if (kn < 16) return Color.parseColor("#1a3a5c");
        if (kn < 20) return Color.parseColor("#3a2000");
        return Color.WHITE;
    }

    private JSONObject fetchJson(String urlStr) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(10000);
            conn.setRequestProperty("User-Agent", "MaritimoWidget/2.1");
            int code = conn.getResponseCode();
            if (code != 200) return null;
            BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream()));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) sb.append(line);
            reader.close();
            return new JSONObject(sb.toString());
        } catch (Exception e) {
            e.printStackTrace();
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }
}

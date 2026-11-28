package hr.maritimo.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Handler;
import android.os.Looper;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MaritimoWidget extends AppWidgetProvider {

    private static final ExecutorService executor = Executors.newSingleThreadExecutor();
    private static final Handler mainHandler = new Handler(Looper.getMainLooper());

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
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_maritimo);
        views.setTextViewText(R.id.widget_status, "...");
        views.setTextViewText(R.id.widget_location, DEFAULT_NAME);
        appWidgetManager.updateAppWidget(appWidgetId, views);

        // Tap opens app
        Intent intent = new Intent(context, MainActivity.class);
        PendingIntent pendingIntent = PendingIntent.getActivity(context, 0, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        views.setOnClickPendingIntent(R.id.widget_root, pendingIntent);

        executor.execute(() -> {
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

                if (weather == null) return;

                JSONObject current = weather.getJSONObject("current");
                double windKn = current.getDouble("wind_speed_10m");
                double gustKn = current.getDouble("wind_gusts_10m");
                double rain = current.optDouble("precipitation", 0);
                double waveM = 0;
                if (marine != null && marine.has("current")) {
                    waveM = marine.getJSONObject("current").optDouble("wave_height", 0);
                }

                // Assess conditions (same logic as app.js)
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

                // Hourly wind data
                JSONArray hourlyTimes = weather.getJSONObject("hourly").getJSONArray("time");
                JSONArray hourlyWind = weather.getJSONObject("hourly").getJSONArray("wind_speed_10m");
                JSONArray hourlyGusts = weather.getJSONObject("hourly").getJSONArray("wind_gusts_10m");
                JSONArray hourlyRain = weather.getJSONObject("hourly").getJSONArray("precipitation");

                // Hourly waves
                JSONArray hourlyWaves = null;
                if (marine != null && marine.has("hourly")) {
                    hourlyWaves = marine.getJSONObject("hourly").optJSONArray("wave_height");
                }

                // Find current hour index
                Calendar cal = Calendar.getInstance(TimeZone.getTimeZone("Europe/Zagreb"));
                int currentHour = cal.get(Calendar.HOUR_OF_DAY);

                int[] hIds = {R.id.widget_h0, R.id.widget_h1, R.id.widget_h2, R.id.widget_h3,
                        R.id.widget_h4, R.id.widget_h5, R.id.widget_h6, R.id.widget_h7};
                int[] tIds = {R.id.widget_t0, R.id.widget_t1, R.id.widget_t2, R.id.widget_t3,
                        R.id.widget_t4, R.id.widget_t5, R.id.widget_t6, R.id.widget_t7};

                RemoteViews finalViews = new RemoteViews(context.getPackageName(), R.layout.widget_maritimo);
                finalViews.setOnClickPendingIntent(R.id.widget_root, pendingIntent);
                finalViews.setTextViewText(R.id.widget_status, statusText);
                finalViews.setInt(R.id.widget_status, "setBackgroundResource", statusBg);
                finalViews.setTextViewText(R.id.widget_location, locName);
                finalViews.setTextViewText(R.id.widget_waves, String.format(Locale.US, "%.1f m", waveM));
                finalViews.setTextViewText(R.id.widget_rain, String.format(Locale.US, "%.0f mm", rain));

                for (int i = 0; i < 8; i++) {
                    int hourIdx = currentHour + i;
                    if (hourIdx < hourlyWind.length()) {
                        int w = (int) Math.round(hourlyWind.getDouble(hourIdx));
                        int g = (int) Math.round(hourlyGusts.getDouble(hourIdx));
                        finalViews.setTextViewText(hIds[i], w + "");
                        finalViews.setTextViewText(tIds[i], String.format(Locale.US, "%02dh", hourIdx % 24));
                        finalViews.setInt(hIds[i], "setBackgroundColor", windColor(w));
                        finalViews.setTextColor(hIds[i], windTextColor(w));
                    } else {
                        finalViews.setTextViewText(hIds[i], "-");
                        finalViews.setTextViewText(tIds[i], "");
                    }
                }

                mainHandler.post(() -> appWidgetManager.updateAppWidget(appWidgetId, finalViews));

            } catch (Exception e) {
                e.printStackTrace();
            }
        });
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
        try {
            URL url = new URL(urlStr);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(10000);
            conn.setRequestProperty("User-Agent", "MaritimoWidget/2.0");
            BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream()));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) sb.append(line);
            reader.close();
            return new JSONObject(sb.toString());
        } catch (Exception e) {
            e.printStackTrace();
            return null;
        }
    }
}

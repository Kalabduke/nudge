package app.tasky.todo.widget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.view.View;
import android.widget.RemoteViews;

import app.tasky.todo.MainActivity;
import app.tasky.todo.R;

import org.json.JSONArray;

/** The Nudge home-screen widget: today's tasks, tap to open the app. */
public class NudgeWidgetProvider extends AppWidgetProvider {

    public static final String PREFS = "nudge_widget";
    private static final int[] ROWS = {
        R.id.widget_row_1,
        R.id.widget_row_2,
        R.id.widget_row_3,
        R.id.widget_row_4,
        R.id.widget_row_5,
    };

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) manager.updateAppWidget(id, build(context));
    }

    /** Redraw every widget on the home screen. */
    public static void refresh(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        ComponentName name = new ComponentName(context, NudgeWidgetProvider.class);
        int[] ids = manager.getAppWidgetIds(name);
        for (int id : ids) manager.updateAppWidget(id, build(context));
    }

    private static RemoteViews build(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.nudge_widget);
        views.setTextViewText(R.id.widget_title, prefs.getString("title", "Today"));

        int shown = 0;
        try {
            JSONArray lines = new JSONArray(prefs.getString("lines", "[]"));
            for (int i = 0; i < ROWS.length; i++) {
                if (i < lines.length()) {
                    views.setTextViewText(ROWS[i], "• " + lines.optString(i));
                    views.setViewVisibility(ROWS[i], View.VISIBLE);
                    shown++;
                } else {
                    views.setViewVisibility(ROWS[i], View.GONE);
                }
            }
        } catch (Exception ignored) {
            for (int row : ROWS) views.setViewVisibility(row, View.GONE);
        }

        if (shown == 0) {
            views.setTextViewText(R.id.widget_row_1, "Nothing due today — enjoy it");
            views.setViewVisibility(R.id.widget_row_1, View.VISIBLE);
        }

        Intent open = new Intent(context, MainActivity.class);
        open.setAction(Intent.ACTION_MAIN);
        open.addCategory(Intent.CATEGORY_LAUNCHER);
        PendingIntent pending = PendingIntent.getActivity(
            context,
            0,
            open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        views.setOnClickPendingIntent(R.id.widget_root, pending);
        return views;
    }
}

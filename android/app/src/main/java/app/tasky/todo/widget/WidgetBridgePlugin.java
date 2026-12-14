package app.tasky.todo.widget;

import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Receives the short task list for the home-screen widget from the web app. */
@CapacitorPlugin(name = "Widget")
public class WidgetBridgePlugin extends Plugin {

    @PluginMethod
    public void update(PluginCall call) {
        Context context = getContext();
        if (context == null) {
            call.reject("No context");
            return;
        }
        String title = call.getString("title", "Today");
        String linesJson = call.getString("linesJson", "[]");

        SharedPreferences prefs = context.getSharedPreferences(NudgeWidgetProvider.PREFS, Context.MODE_PRIVATE);
        prefs
            .edit()
            .putString("title", title == null ? "Today" : title)
            .putString("lines", linesJson == null ? "[]" : linesJson)
            .apply();

        NudgeWidgetProvider.refresh(context);
        call.resolve();
    }
}

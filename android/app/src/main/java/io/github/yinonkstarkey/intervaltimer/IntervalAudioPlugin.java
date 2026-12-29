package io.github.yinonkstarkey.intervaltimer;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONException;
import org.json.JSONObject;

/** Bridge between native-engine.js and TimerService. */
@CapacitorPlugin(name = "IntervalAudio")
public class IntervalAudioPlugin extends Plugin {

    @Override
    public void load() {
        TimerService.onChange = () -> notifyListeners("change", status());
    }

    @Override
    protected void handleOnDestroy() {
        TimerService.onChange = null;
    }

    @PluginMethod
    public void start(PluginCall call) {
        askForNotifications();
        onMain(call, () -> TimerService.start(
            getContext(), new JSONObject(call.getString("plan", "")), call.getString("config")));
    }

    @PluginMethod
    public void pause(PluginCall call) {
        onMain(call, TimerService::pause);
    }

    @PluginMethod
    public void resume(PluginCall call) {
        onMain(call, TimerService::resume);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        onMain(call, TimerService::stop);
    }

    @PluginMethod
    public void status(PluginCall call) {
        onMain(call, () -> {});
    }

    private interface Action {
        void run() throws JSONException;
    }

    /** All session control happens on the main thread. */
    private void onMain(PluginCall call, Action action) {
        getActivity().runOnUiThread(() -> {
            try {
                action.run();
                call.resolve(status());
            } catch (Exception e) {
                call.reject("The timer could not start: " + e.getMessage(), e);
            }
        });
    }

    private static JSObject status() {
        TimerSession session = TimerService.session;
        JSObject status = new JSObject();
        status.put("state", session == null ? "idle" : session.state().name().toLowerCase(java.util.Locale.ROOT));
        status.put("elapsed", session == null ? 0 : session.elapsed());
        status.put("config", TimerService.config);
        return status;
    }

    /** The timer works without this permission, but its pause and stop buttons are then hidden. */
    private void askForNotifications() {
        if (Build.VERSION.SDK_INT >= 33
            && getContext().checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            getActivity().requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 1);
        }
    }
}

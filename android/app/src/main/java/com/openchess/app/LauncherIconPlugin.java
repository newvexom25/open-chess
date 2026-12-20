package com.openchess.app;

import android.content.ComponentName;
import android.content.pm.PackageManager;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Switches the Android launcher alias so the home-screen icon follows the selected app skin. */
@CapacitorPlugin(name = "LauncherIcon")
public class LauncherIconPlugin extends Plugin {
    private static final String[] ALIASES = {
        "com.openchess.app.MainActivityClassic",
        "com.openchess.app.MainActivityPremium",
        "com.openchess.app.MainActivityPremiumBlue",
        "com.openchess.app.MainActivityLight"
    };

    @PluginMethod
    public void setIcon(PluginCall call) {
        String skin = call.getString("skin", "classic");
        int selected;
        switch (skin) {
            case "premium": selected = 1; break;
            case "premium-blue": selected = 2; break;
            case "light": selected = 3; break;
            case "classic":
            default: selected = 0; break;
        }
        try {
            PackageManager manager = getContext().getPackageManager();
            for (int i = 0; i < ALIASES.length; i++) {
                ComponentName component = new ComponentName(getContext(), ALIASES[i]);
                manager.setComponentEnabledSetting(
                    component,
                    i == selected ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED : PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                    PackageManager.DONT_KILL_APP
                );
            }
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not update the launcher icon", error);
        }
    }
}

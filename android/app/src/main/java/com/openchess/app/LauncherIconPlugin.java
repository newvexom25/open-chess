package com.openchess.app;

import android.content.ComponentName;
import android.content.pm.PackageManager;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Switches the Android launcher alias without interrupting the running activity. */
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
            ComponentName destination = new ComponentName(getContext(), ALIASES[selected]);
            // Enable the destination before disabling the old alias: never remove the launch entry first.
            if (!isEnabled(manager, destination, selected == 0)) {
                manager.setComponentEnabledSetting(
                    destination,
                    PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                    PackageManager.DONT_KILL_APP
                );
            }

            // Skip aliases already in their requested state to avoid redundant package refreshes.
            for (int i = 0; i < ALIASES.length; i++) {
                if (i == selected) continue;
                ComponentName component = new ComponentName(getContext(), ALIASES[i]);
                if (isEnabled(manager, component, i == 0)) {
                    manager.setComponentEnabledSetting(
                        component,
                        PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                        PackageManager.DONT_KILL_APP
                    );
                }
            }
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not update the launcher icon", error);
        }
    }

    private boolean isEnabled(PackageManager manager, ComponentName component, boolean manifestDefault) {
        int state = manager.getComponentEnabledSetting(component);
        if (state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) return true;
        if (state == PackageManager.COMPONENT_ENABLED_STATE_DISABLED) return false;
        return manifestDefault;
    }
}

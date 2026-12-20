package com.openchess.app;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // before super: the bridge is built there, and it hands the launch intent to the plugins
        registerPlugin(SharedTextPlugin.class);
        registerPlugin(NativeTtsPlugin.class);
        registerPlugin(NativeEnginePlugin.class);
        registerPlugin(LauncherIconPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}

package com.saathi.app;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(ShareImagePlugin.class);
        registerPlugin(LiveLocationPlugin.class); // must come before super.onCreate, which builds the bridge
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}

package com.scribeops.app

import android.os.Bundle
import androidx.activity.EdgeToEdge
import com.getcapacitor.BridgeActivity

/** Hosts the deployed web app (docs/adr/0001). Native behaviour lives in [NativeBridgePlugin]. */
class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(NativeBridgePlugin::class.java)
        super.onCreate(savedInstanceState)
        EdgeToEdge.enable(this)
    }
}

package io.github.ness.mobile.data

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import java.net.Inet4Address

/**
 * Discovers NESS Desktop instances advertising `_ness-connect._tcp.` on local Wi-Fi
 * using Android's native NsdManager + WifiManager.MulticastLock.
 */
class LanDiscoveryManager(private val context: Context) {
    private val nsdManager = context.getSystemService(Context.NSD_SERVICE) as? NsdManager
    private var multicastLock: WifiManager.MulticastLock? = null
    private var discoveryListener: NsdManager.DiscoveryListener? = null
    private var discovering = false

    private val _hosts = MutableStateFlow<List<DiscoveredDesktop>>(emptyList())
    val hosts: StateFlow<List<DiscoveredDesktop>> = _hosts.asStateFlow()

    private val _isScanning = MutableStateFlow(false)
    val isScanning: StateFlow<Boolean> = _isScanning.asStateFlow()

    fun startDiscovery() {
        if (discovering || nsdManager == null) return
        try {
            val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            if (wifi != null && multicastLock == null) {
                multicastLock = wifi.createMulticastLock("ness-connect-mdns").apply {
                    setReferenceCounted(true)
                    acquire()
                }
            }
        } catch (_: Throwable) {}

        val listener = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(regType: String) {
                discovering = true
                _isScanning.value = true
            }

            override fun onServiceFound(serviceInfo: NsdServiceInfo) {
                if (!serviceInfo.serviceType.contains("_ness-connect")) return
                try {
                    @Suppress("DEPRECATION")
                    nsdManager.resolveService(serviceInfo, object : NsdManager.ResolveListener {
                        override fun onResolveFailed(si: NsdServiceInfo, errorCode: Int) {}
                        override fun onServiceResolved(resolved: NsdServiceInfo) {
                            @Suppress("DEPRECATION")
                            val addr = resolved.host ?: return
                            val ip = (addr as? Inet4Address)?.hostAddress ?: addr.hostAddress ?: return
                            val port = resolved.port.takeIf { it > 0 } ?: 38480
                            val attrs = resolved.attributes ?: emptyMap()
                            val friendlyName = attrs["name"]?.let { String(it, Charsets.UTF_8) }
                                ?.takeIf { it.isNotBlank() }
                                ?: resolved.serviceName.substringBefore(".")
                            val id = attrs["id"]?.let { String(it, Charsets.UTF_8) }
                                ?.takeIf { it.isNotBlank() }
                                ?: "$ip:$port"
                            val item = DiscoveredDesktop(id = id, name = friendlyName, host = ip, port = port)
                            _hosts.update { current ->
                                (current.filterNot { it.id == item.id || (it.host == item.host && it.port == item.port) }) + item
                            }
                        }
                    })
                } catch (_: Throwable) {}
            }

            override fun onServiceLost(serviceInfo: NsdServiceInfo) {
                val name = serviceInfo.serviceName.substringBefore(".")
                _hosts.update { list -> list.filterNot { it.id == name || it.name == name } }
            }

            override fun onDiscoveryStopped(serviceType: String) {
                discovering = false
                _isScanning.value = false
            }

            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
                discovering = false
                _isScanning.value = false
                stopDiscovery()
            }

            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {
                discovering = false
                _isScanning.value = false
            }
        }

        discoveryListener = listener
        try {
            nsdManager.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, listener)
        } catch (_: Throwable) {
            discovering = false
            _isScanning.value = false
        }
    }

    fun stopDiscovery() {
        val listener = discoveryListener
        discoveryListener = null
        if (discovering && listener != null) {
            try { nsdManager?.stopServiceDiscovery(listener) } catch (_: Throwable) {}
        }
        discovering = false
        _isScanning.value = false
        try {
            multicastLock?.let { if (it.isHeld) it.release() }
        } catch (_: Throwable) {}
        multicastLock = null
    }

    companion object {
        private const val SERVICE_TYPE = "_ness-connect._tcp."
    }
}

package dev.lunel.app

import androidx.core.content.ContextCompat
import androidx.webkit.ProxyConfig
import androidx.webkit.ProxyController
import androidx.webkit.WebViewFeature
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

class BrowserProxyPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(BrowserProxyModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}

private class BrowserProxyModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "LunelBrowserProxy"

  @ReactMethod
  fun setPort(port: Int, promise: Promise) {
    val executor = ContextCompat.getMainExecutor(reactApplicationContext)
    executor.execute {
      try {
        check(WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE))
        require(port in 0..65535)
        val proxy = ProxyController.getInstance()
        val done = Runnable { promise.resolve(null) }
        if (port == 0) {
          proxy.clearProxyOverride(executor, done)
        } else {
          val config = ProxyConfig.Builder()
            .addProxyRule("http://127.0.0.1:$port")
            .removeImplicitRules()
            .build()
          proxy.setProxyOverride(config, executor, done)
        }
      } catch (error: Exception) {
        promise.reject("WEBVIEW_PROXY", error)
      }
    }
  }
}

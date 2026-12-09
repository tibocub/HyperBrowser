package org.hyperscape.app

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import java.io.ByteArrayInputStream
import java.io.InputStream

fun response(status: Int, type: String, body: InputStream, headers: Map<String, String> = emptyMap()): WebResourceResponse {
  val reason = mapOf(200 to "OK", 403 to "Forbidden", 404 to "Not Found", 503 to "Unavailable")[status] ?: "Error"
  val charset = if (type.startsWith("text/") || type == "application/json") "utf-8" else null
  return WebResourceResponse(type, charset, status, reason, headers + ("Cache-Control" to "no-store"), body)
}

fun refused(status: Int = 403) = response(status, "text/plain", ByteArrayInputStream(ByteArray(0)))

// A WebView that shows one origin only. `serve` runs on a WebView thread and may block.
@SuppressLint("SetJavaScriptEnabled")
fun lockedWebView(context: Context, origin: String, serve: (Uri) -> WebResourceResponse, loading: (Boolean) -> Unit): WebView {
  val view = WebView(context)
  view.settings.apply {
    javaScriptEnabled = true
    domStorageEnabled = true
    databaseEnabled = true
    allowFileAccess = false
    allowContentAccess = false
    mediaPlaybackRequiresUserGesture = true
    setSupportMultipleWindows(false)
    javaScriptCanOpenWindowsAutomatically = false
    safeBrowsingEnabled = false // it sends URLs to Google
    setGeolocationEnabled(false)
  }
  view.webViewClient = object : WebViewClient() {
    // Everything the page asks for comes here, and nothing goes to the network.
    override fun shouldInterceptRequest(v: WebView, request: WebResourceRequest): WebResourceResponse {
      val url = request.url
      return if ("${url.scheme}://${url.host}" == origin) serve(url) else refused()
    }
    override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean =
      "${request.url.scheme}://${request.url.host}" != origin
    override fun onPageStarted(v: WebView, url: String, favicon: android.graphics.Bitmap?) = loading(true)
    override fun onPageFinished(v: WebView, url: String) = loading(false)
  }
  view.webChromeClient = object : WebChromeClient() {
    override fun onPermissionRequest(request: PermissionRequest) = request.deny()
  }
  return view
}

class Site(val view: WebView, var reply: JavaScriptReplyProxy? = null)

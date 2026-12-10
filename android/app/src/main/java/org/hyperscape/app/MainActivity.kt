package org.hyperscape.app

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.graphics.Color
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.webkit.ValueCallback
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.TextView
import android.widget.Toast
import androidx.webkit.ProxyConfig
import androidx.webkit.ProxyController
import androidx.webkit.ServiceWorkerClientCompat
import androidx.webkit.ServiceWorkerControllerCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

private const val SHELL = "https://shell.hyperscape.invalid"
private const val CSP = "default-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' data: blob:"
private const val PICK = 7 // request code of the file picker

class MainActivity : Activity() {
  private lateinit var root: FrameLayout
  private lateinit var ui: WebView
  private lateinit var host: Bare
  private var updater: Bare? = null
  private var uiReply: androidx.webkit.JavaScriptReplyProxy? = null
  private val sites = HashMap<Int, Site>()
  private var current = 0
  private var bars = 0
  private var cover = false

  private val nextId = AtomicInteger(1)
  private val uiCalls = HashMap<Int, Int>() // our id -> the page's
  private val siteCalls = HashMap<Int, Pair<Int, Int>>() // our id -> (tab, the page's)
  private val serving = ConcurrentHashMap<Int, CompletableFuture<JSONObject>>()

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val missing = listOf(WebViewFeature.DOCUMENT_START_SCRIPT, WebViewFeature.WEB_MESSAGE_LISTENER, WebViewFeature.PROXY_OVERRIDE)
      .filterNot { WebViewFeature.isFeatureSupported(it) }
    // without these a site could not be kept off the network: do not start
    if (missing.isNotEmpty()) {
      Toast.makeText(this, "Update Android System WebView to use Hyperscape", Toast.LENGTH_LONG).show()
      return finish()
    }
    if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) WebView.setWebContentsDebuggingEnabled(true)

    // a proxy nobody listens on: Chromium resolves no name and opens no connection of its own
    ProxyController.getInstance().setProxyOverride(
      ProxyConfig.Builder().addProxyRule("127.0.0.1:1").removeImplicitRules().build(), { it.run() }, {})
    // service workers' requests skip a view's client
    if (WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_BASIC_USAGE)) {
      ServiceWorkerControllerCompat.getInstance().setServiceWorkerClient(object : ServiceWorkerClientCompat() {
        override fun shouldInterceptRequest(request: android.webkit.WebResourceRequest): WebResourceResponse = refused()
      })
    }

    root = FrameLayout(this)
    root.fitsSystemWindows = true
    setContentView(root)
    startHost()
    startUi()
    startUpdater()
  }

  private fun text(asset: String) = assets.open(asset).bufferedReader().use { it.readText() }

  private fun startHost() {
    // a test may point a debug build at a local DHT
    val debug = applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
    val bootstrap = if (debug) intent.getStringExtra("bootstrap") ?: "" else ""
    host = Bare(this, "host.bundle",
      listOf(filesDir.path, cacheDir.path, BuildConfig.VERSION_NAME, Build.MODEL, bootstrap, text("preset.json"))) { heard(it) }
  }

  private fun startUpdater() {
    val debug = applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
    val upgrade = (if (debug) intent.getStringExtra("upgrade") else null) ?: BuildConfig.UPGRADE
    if (upgrade.isEmpty()) return
    val bootstrap = if (debug) intent.getStringExtra("bootstrap") ?: "" else ""
    val delay = if (debug) intent.getStringExtra("delay") ?: "" else ""
    updater = Bare(this, "updater.bundle",
      listOf(filesDir.path, BuildConfig.VERSION_NAME, upgrade, bootstrap, delay)) { m ->
      Log.i("Hyperscape", "updater: $m")
      if (m.getString("t") == "update") host.send(m)
    }
  }

  private fun startUi() {
    ui = lockedWebView(this, SHELL, { url ->
      val path = url.path!!.removePrefix("/").ifEmpty { "index.html" }
      val type = when (path.substringAfterLast('.')) {
        "html" -> "text/html"; "js" -> "text/javascript"; "css" -> "text/css"; "png" -> "image/png"; "woff2" -> "font/woff2"
        else -> "application/octet-stream"
      }
      try { response(200, type, assets.open("ui/$path")) } catch (e: Exception) { refused(404) }
    }) {}
    WebViewCompat.addWebMessageListener(ui, "__hs", setOf(SHELL)) { _, message, _, mainFrame, reply ->
      if (!mainFrame) return@addWebMessageListener
      uiReply = reply
      val m = JSONObject(message.data!!)
      val id = nextId.getAndIncrement()
      uiCalls[id] = m.getInt("n")
      host.send(JSONObject().put("t", "ui").put("id", id).put("op", m.getString("op")).put("args", m.optJSONObject("args")))
    }
    WebViewCompat.addDocumentStartJavaScript(ui, text("ui-shim.js"), setOf(SHELL))
    root.addView(ui, FrameLayout.LayoutParams(-1, -1))
    ui.loadUrl("$SHELL/index.html")
  }

  // A site's file input: the system picker, then what was chosen (or nothing) back to the page.
  private var chosen: ValueCallback<Array<Uri>>? = null
  override fun onActivityResult(request: Int, result: Int, data: Intent?) {
    if (request != PICK) return super.onActivityResult(request, result, data)
    val uris = if (result != RESULT_OK || data == null) null
      else data.clipData?.let { c -> Array(c.itemCount) { c.getItemAt(it).uri } } ?: data.data?.let { arrayOf(it) }
    chosen?.onReceiveValue(uris)
    chosen = null
  }
  private fun choose(intent: Intent, callback: ValueCallback<Array<Uri>>) {
    chosen?.onReceiveValue(null) // a picker already open: that page gets nothing
    chosen = callback
    startActivityForResult(intent, PICK)
  }

  private fun createSite(tab: Int, key: String, dynamic: Boolean, query: String, controls: JSONObject?) {
    val origin = "https://$key.hyper"
    val view = lockedWebView(this, origin, { url -> serveSite(key, url) }, ::choose) { loading -> nav(tab, loading) }
    val site = Site(view)
    site.game = controls != null
    sites[tab] = site
    WebViewCompat.addDocumentStartJavaScript(view, text("guard.js"), setOf("*"))
    WebViewCompat.addDocumentStartJavaScript(view, text("theme.js"), setOf(origin))
    // a game's touch controls: the manifest's key names (the engine checked them), then the overlay that presses them
    if (controls != null) WebViewCompat.addDocumentStartJavaScript(view, "window.__hsControls = JSON.parse(" + JSONObject.quote(controls.toString()) + ");\n" + text("controller.js"), setOf(origin))
    if (dynamic) {
      WebViewCompat.addWebMessageListener(view, "__hs", setOf(origin)) { _, message, _, mainFrame, reply ->
        if (!mainFrame) return@addWebMessageListener
        site.reply = reply
        val m = JSONObject(message.data!!)
        val id = nextId.getAndIncrement()
        siteCalls[id] = tab to m.getInt("n")
        host.send(JSONObject().put("t", "site").put("id", id).put("tab", tab).put("channel", m.getString("channel")).put("msg", m.get("msg")))
      }
      WebViewCompat.addDocumentStartJavaScript(view, text("site-preload.js"), setOf(origin))
    }
    view.visibility = View.GONE
    root.addView(view, FrameLayout.LayoutParams(-1, -1))
    view.loadUrl("$origin/$query")
  }

  // On a WebView thread: ask the worklet, wait for it.
  private fun serveSite(key: String, url: Uri): WebResourceResponse {
    val id = nextId.getAndIncrement()
    val answer = CompletableFuture<JSONObject>()
    serving[id] = answer
    runOnUiThread { host.send(JSONObject().put("t", "serve").put("id", id).put("key", key).put("path", url.path ?: "/")) }
    val m = try { answer.get(60, TimeUnit.SECONDS) } catch (e: Exception) { return refused(503) } finally { serving.remove(id) }
    if (m.getInt("status") != 200) return refused(m.getInt("status"))
    val file = File(m.getString("file"))
    val body = FileInputStream(file)
    file.delete() // the open stream keeps it
    return response(200, m.getString("type"), body, mapOf(
      "Content-Security-Policy" to CSP,
      "Cross-Origin-Opener-Policy" to "same-origin",
      "Cross-Origin-Embedder-Policy" to "require-corp"))
  }

  private fun nav(tab: Int, loading: Boolean) {
    val view = sites[tab]?.view ?: return
    host.send(JSONObject().put("t", "nav").put("tab", tab).put("loading", loading).put("canBack", view.canGoBack()).put("canForward", view.canGoForward()))
  }

  // The desktop's layout: the frame fills the window, a site view lies over everything under the bars.
  // A game fills the screen, turned sideways: no bars, no system bars. Its own button (below) comes and goes.
  private var immersive = false
  private var fab: TextView? = null
  private fun gameMode(on: Boolean) {
    immersive = on
    requestedOrientation = if (on) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    // the decor stops reserving room for the bars (it kept the status bar's width at the side), and the bars hide
    if (Build.VERSION.SDK_INT >= 30) {
      window.setDecorFitsSystemWindows(!on)
      window.insetsController?.let {
        if (on) { it.hide(WindowInsets.Type.systemBars()); it.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE }
        else it.show(WindowInsets.Type.systemBars())
      }
    } else {
      @Suppress("DEPRECATION")
      window.decorView.systemUiVisibility = if (on) View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY else View.SYSTEM_UI_FLAG_VISIBLE
    }
    // the root's own padding (for the bars) goes too
    root.fitsSystemWindows = !on
    if (on) root.setPadding(0, 0, 0, 0) else root.requestApplyInsets()
    layout()
  }

  private fun layout() {
    val game = sites[current]?.game == true && !cover
    if (immersive && !game) return gameMode(false)
    val density = resources.displayMetrics.density
    val top = if (immersive) 0 else (bars * density).toInt()
    val button = fab ?: TextView(this).also { b ->
      b.textSize = 22f
      b.gravity = Gravity.CENTER
      b.setTextColor(Color.BLACK)
      b.setBackgroundColor(0x99FFFFFF.toInt())
      b.setOnClickListener { gameMode(!immersive) }
      root.addView(b, FrameLayout.LayoutParams((44 * density).toInt(), (44 * density).toInt(), Gravity.TOP or Gravity.END))
      fab = b
    }
    button.text = if (immersive) "\u2715" else "\u26F6"
    // over a game it is smaller and see-through: it should not hide the page's own controls
    val size = ((if (immersive) 34 else 44) * density).toInt()
    (button.layoutParams as FrameLayout.LayoutParams).apply { width = size; height = size }
    button.textSize = if (immersive) 16f else 22f
    button.setBackgroundColor(if (immersive) 0x55FFFFFF else 0x99FFFFFF.toInt())
    button.visibility = if (game) View.VISIBLE else View.GONE
    (button.layoutParams as FrameLayout.LayoutParams).topMargin = top + (8 * density).toInt()
    (button.layoutParams as FrameLayout.LayoutParams).marginEnd = (8 * density).toInt()
    button.bringToFront()
    for ((tab, site) in sites) {
      val show = tab == current && !cover
      site.view.visibility = if (show) View.VISIBLE else View.GONE
      val params = site.view.layoutParams as FrameLayout.LayoutParams
      if (params.topMargin != top) { params.topMargin = top; site.view.layoutParams = params }
    }
  }

  private fun heard(m: JSONObject) {
    when (m.getString("t")) {
      "log" -> Log.i("Hyperscape", m.getString("line"))
      "state", "devices", "pair", "circles" -> uiReply?.postMessage(m.toString())
      "layout" -> { current = m.getInt("current"); bars = m.getInt("bars"); cover = m.getBoolean("cover"); layout() }
      "served" -> serving[m.getInt("id")]?.complete(m) ?: run { if (m.has("file")) File(m.getString("file")).delete() }
      "reply" -> {
        val id = m.getInt("id")
        uiCalls.remove(id)?.let { uiReply?.postMessage(m.put("n", it).toString()) }
        siteCalls.remove(id)?.let { (tab, n) -> sites[tab]?.reply?.postMessage(m.put("n", n).toString()) }
      }
      "event" -> sites[m.getInt("tab")]?.reply?.postMessage(m.toString())
      "view" -> {
        val tab = m.getInt("tab")
        when (m.getString("cmd")) {
          "create" -> createSite(tab, m.getString("key"), m.getBoolean("dynamic"), m.optString("query"), m.optJSONObject("controls"))
          "close" -> sites.remove(tab)?.let { root.removeView(it.view); it.view.destroy() }
          "back" -> sites[tab]?.view?.goBack()
          "forward" -> sites[tab]?.view?.goForward()
          "reload" -> sites[tab]?.view?.reload()
        }
      }
      "ask" -> {
        val answer = { yes: Boolean -> host.send(JSONObject().put("t", "answer").put("id", m.getInt("id")).put("yes", yes)) }
        AlertDialog.Builder(this).setTitle(m.getString("title")).setMessage(m.getString("detail"))
          .setPositiveButton(m.getString("yes")) { _, _ -> answer(true) }
          .setNegativeButton(m.getString("no")) { _, _ -> answer(false) }
          .setOnCancelListener { answer(false) }
          .show()
      }
      "say" -> AlertDialog.Builder(this).setTitle(m.getString("title")).setMessage(m.getString("detail")).setPositiveButton("OK", null).show()
      "install" -> install(File(m.getString("file")))
    }
  }

  // Android refuses an APK signed with another key or older than this one. From Android 12 an app that installed
  // itself updates without a question; the first time, the person is asked.
  private fun install(apk: File) {
    if (!packageManager.canRequestPackageInstalls()) {
      Toast.makeText(this, "Allow Hyperscape to install its updates, then try again", Toast.LENGTH_LONG).show()
      return startActivity(Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
    }
    Thread {
      try {
        val installer = packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setAppPackageName(packageName)
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        val id = installer.createSession(params)
        installer.openSession(id).use { session ->
          session.openWrite("base.apk", 0, apk.length()).use { out -> apk.inputStream().use { it.copyTo(out) }; session.fsync(out) }
          val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
          session.commit(PendingIntent.getActivity(this, id, Intent(this, MainActivity::class.java).setAction("installed"), flags).intentSender)
        }
      } catch (e: Exception) {
        Log.e("Hyperscape", "install", e)
        runOnUiThread { Toast.makeText(this, "Could not install the update: ${e.message}", Toast.LENGTH_LONG).show() }
      }
    }.start()
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    if (intent.action != "installed") return
    val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
    if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
      @Suppress("DEPRECATION") val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
      if (confirm != null) startActivity(confirm)
    } else if (status != PackageInstaller.STATUS_SUCCESS) {
      Toast.makeText(this, "Update not installed: ${intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)}", Toast.LENGTH_LONG).show()
    }
  }

  @Deprecated("Deprecated in Java")
  override fun onBackPressed() {
    val site = sites[current]?.view
    when {
      immersive -> gameMode(false)
      cover -> moveTaskToBack(true)
      site?.canGoBack() == true -> site.goBack()
      current != 0 -> host.send(JSONObject().put("t", "desktop"))
      else -> moveTaskToBack(true) // stay running: this device keeps serving
    }
  }

  // Shortcut for the prototype: nothing is served while the app is away (a foreground service would).
  override fun onStart() {
    super.onStart()
    if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
    startForegroundService(Intent(this, KeepAlive::class.java)) // the engine runs on in the background: no suspend
  }
}

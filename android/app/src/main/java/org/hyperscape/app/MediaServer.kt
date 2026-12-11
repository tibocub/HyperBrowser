package org.hyperscape.app

import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import kotlin.concurrent.thread

/**
 * What the viewer shows (a picture, a sound, a video, a PDF) is served over plain HTTP on this device's loopback: the WebView's
 * own network code then does what players need (ranges, seeking, retries), which an intercepted request cannot give it.
 * Only the address a page was handed works: `/<site key>/<token>`, the token being the grant the worklet made. `ask` is the
 * worklet: a site's path, with the player's Range; it answers a file holding those bytes.
 */
class MediaServer(private val ask: (key: String, path: String, range: String?) -> JSONObject?) {
  private val server = ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"))
  val port: Int get() = server.localPort

  init {
    thread(isDaemon = true, name = "media-server") {
      while (true) {
        val socket = try { server.accept() } catch (e: Exception) { return@thread }
        thread(isDaemon = true, name = "media-conn") { try { socket.use { serve(it) } } catch (e: Exception) { /* a player that went away */ } }
      }
    }
  }

  private val reasons = mapOf(200 to "OK", 204 to "No Content", 206 to "Partial Content", 404 to "Not Found", 416 to "Range Not Satisfiable", 500 to "Error", 503 to "Unavailable")

  private fun serve(socket: Socket) {
    val input = socket.getInputStream().bufferedReader(Charsets.ISO_8859_1)
    val out = socket.getOutputStream()
    val request = input.readLine()?.split(' ') ?: return
    if (request.size < 2) return
    var range: String? = null
    while (true) {
      val line = input.readLine() ?: break
      if (line.isEmpty()) break
      if (line.startsWith("range:", true)) range = line.substringAfter(':').trim()
    }
    val method = request[0]
    val parts = request[1].removePrefix("/").split('/')
    val cors = mapOf(
      "Access-Control-Allow-Origin" to "*", // a PDF viewer fetches it: the page's origin differs
      "Access-Control-Allow-Headers" to "range",
      "Access-Control-Expose-Headers" to "Content-Range, Accept-Ranges, Content-Length",
      "Cross-Origin-Resource-Policy" to "cross-origin")
    if (method == "OPTIONS") return head(out, 204, cors + ("Content-Length" to "0"))
    if ((method != "GET" && method != "HEAD") || parts.size != 2 || !Regex("[a-z0-9]{52}").matches(parts[0]) || !Regex("[0-9a-f]{32}").matches(parts[1])) return head(out, 404, cors + ("Content-Length" to "0"))
    val m = ask(parts[0], "/.hb/view/" + parts[1], range) ?: return head(out, 503, cors + ("Content-Length" to "0"))
    val status = m.getInt("status")
    val headers = HashMap(cors)
    m.optJSONObject("headers")?.let { h -> h.keys().forEach { k -> headers[k] = h.getString(k) } }
    if (m.has("type")) headers["Content-Type"] = m.getString("type")
    val file = if (m.has("file")) File(m.getString("file")) else null
    try {
      if (file == null || (status != 200 && status != 206)) return head(out, if (status == 416) 416 else if (status in reasons) status else 500, headers + ("Content-Length" to "0"))
      head(out, status, headers + ("Content-Length" to file.length().toString()))
      if (method == "GET") FileInputStream(file).use { it.copyTo(out, 64 * 1024) }
      out.flush()
    } finally { file?.delete() }
  }

  private fun head(out: java.io.OutputStream, status: Int, headers: Map<String, String>) {
    val sb = StringBuilder("HTTP/1.1 $status ${reasons[status] ?: "Error"}\r\n")
    for ((k, v) in headers) sb.append(k).append(": ").append(v).append("\r\n")
    sb.append("Connection: close\r\n\r\n")
    out.write(sb.toString().toByteArray(Charsets.ISO_8859_1))
    out.flush()
  }
}

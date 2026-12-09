package org.hyperscape.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.Process

// Keeps the process, and so the engine, alive while the app is in the background: friends' messages and requests
// arrive and what is sent leaves. The notification's Quit stops it all.
class KeepAlive : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == QUIT) {
      stopForeground(STOP_FOREGROUND_REMOVE)
      Process.killProcess(Process.myPid())
      return START_NOT_STICKY
    }
    val manager = getSystemService(NotificationManager::class.java)
    manager.createNotificationChannel(NotificationChannel("running", "Hyperscape running", NotificationManager.IMPORTANCE_LOW))
    val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
    val quit = PendingIntent.getService(this, 1, Intent(this, KeepAlive::class.java).setAction(QUIT), PendingIntent.FLAG_IMMUTABLE)
    val notification = Notification.Builder(this, "running")
      .setSmallIcon(R.drawable.ic_notification).setContentTitle("Hyperscape is running").setContentText("Staying connected to receive messages")
      .setContentIntent(open).setOngoing(true)
      .addAction(Notification.Action.Builder(null, "Quit", quit).build())
      .build()
    if (Build.VERSION.SDK_INT >= 34) startForeground(1, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
    else startForeground(1, notification)
    return START_STICKY
  }

  companion object { const val QUIT = "org.hyperscape.app.QUIT" }
}

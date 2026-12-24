package dev.monoid.link;

import android.content.Intent;
import android.os.Bundle;
import dev.invar.MainActivity;

/**
 * Invar MainActivity subclass for monoid.link native Android UI.
 * Attaches KeystoreBridge to the active Context/Activity and forwards QR scan results.
 */
public final class MonoidLinkActivity extends MainActivity {
  @Override
  protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    try {
      // Ensure libinvar_android.so (which embeds link_keystore + quirc) is loaded before nativeAttach.
      Class.forName("dev.invar.Native");
    } catch (ClassNotFoundException ignored) {}
    KeystoreBridge.nativeAttach(getApplicationContext());
    KeystoreBridge.setActivity(this);
  }

  @Override
  protected void onResume() {
    super.onResume();
    KeystoreBridge.setActivity(this);
  }

  @Override
  @SuppressWarnings("deprecation")
  protected void onActivityResult(int request, int result, Intent data) {
    if (request == KeystoreBridge.REQ_SCAN_QR) {
      KeystoreBridge.onScanActivityResult(request, result, data);
      return;
    }
    super.onActivityResult(request, result, data);
  }
}

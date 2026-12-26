package dev.monoid.link;

import android.content.Intent;
import android.os.Bundle;
import android.system.ErrnoException;
import android.system.Os;
import dev.invar.MainActivity;
import java.io.File;

/**
 * Invar MainActivity subclass for monoid.link native Android UI.
 * Sets private storage env defaults before super.onCreate, attaches KeystoreBridge early
 * so Native.start() sees an attached bridge immediately, and forwards QR scan results.
 */
public final class MonoidLinkActivity extends MainActivity {
  @Override
  protected void onCreate(Bundle saved) {
    File filesDir = getFilesDir();
    if (filesDir != null) {
      // Do not mkdirs() here so native ensure_private_dir creates the directory with 0700.
      // overwrite=false keeps dev.invar.env / test-intent env overrides authoritative.
      try {
        Os.setenv("MONOID_LINK_HOME", new File(filesDir, "monoid-link").getAbsolutePath(), false);
      } catch (ErrnoException ignored) {}
      try {
        Os.setenv("HOME", filesDir.getAbsolutePath(), false);
      } catch (ErrnoException ignored) {}
    }
    try {
      // Ensure libinvar_android.so (which embeds link_keystore + quirc) is loaded before nativeAttach.
      Class.forName("dev.invar.Native");
    } catch (ClassNotFoundException ignored) {}
    KeystoreBridge.nativeAttach(getApplicationContext());
    KeystoreBridge.setActivity(this);
    super.onCreate(saved);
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

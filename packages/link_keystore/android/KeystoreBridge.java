package dev.monoid.link;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyInfo;
import android.security.keystore.KeyProperties;
import java.lang.ref.WeakReference;
import java.math.BigInteger;
import java.security.KeyFactory;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECPoint;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Android Keystore StrongBox/TEE P-256 user-presence bridge invoked by keystore_android.c.
 * - Reports honest hardware backing (StrongBox or TEE) via the leading byte of generateP256().
 * - Uses interactive BiometricPrompt (CryptoObject wrapping Signature) when an Activity is
 *   attached on API 28+; returns null honestly when headless, cancelled, or auth fails.
 */
public final class KeystoreBridge {
  private static final String KEYSTORE = "AndroidKeyStore";
  private static final String ALIAS_PREFIX = "monoid.link.approval.";
  private static final long AUTH_TIMEOUT_SEC = 60L;

  private static volatile WeakReference<Activity> sActivity = new WeakReference<>(null);
  private static final Executor sAuthExecutor = Executors.newSingleThreadExecutor();

  public static native void nativeAttach(Context appContext);
  /** Decode an 8-bit grayscale Y-plane frame using built-in C99 quirc; returns null when no QR code found. */
  public static native String nativeDecodeQrLuma(byte[] luma, int width, int height);

  private KeystoreBridge() {}

  public static void setActivity(Activity activity) {
    sActivity = new WeakReference<>(activity);
  }

  private static Activity resolveActivity(Context ctx) {
    if (ctx instanceof Activity) {
      return (Activity) ctx;
    }
    return sActivity.get();
  }

  /**
   * Returns capability bitmask:
   *   bit 0 (1): hardware-backed AndroidKeyStore available (StrongBox or TEE)
   *   bit 1 (2): interactive BiometricPrompt available (API 28+, device secure, Activity attached)
   */
  public static int capabilities(Context ctx) {
    int flags = 0;
    if (ctx != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      if (ctx.getPackageManager().hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE)) {
        flags |= 1;
      }
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      flags |= 1;
    }
    if (ctx != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && resolveActivity(ctx) != null) {
      KeyguardManager km = (KeyguardManager) ctx.getSystemService(Context.KEYGUARD_SERVICE);
      if (km != null && km.isDeviceSecure()) {
        flags |= 2;
      }
    }
    return flags;
  }

  private static byte[] toFixed32(BigInteger v) {
    byte[] raw = v.toByteArray();
    byte[] out = new byte[32];
    if (raw.length > 32) {
      System.arraycopy(raw, raw.length - 32, out, 0, 32);
    } else {
      System.arraycopy(raw, 0, out, 32 - raw.length, raw.length);
    }
    return out;
  }

  /** Returns 66 bytes: [hw_backed (0|1), 0x04, x_32B, y_32B]. */
  public static byte[] generateP256(String keyId) throws Exception {
    String alias = ALIAS_PREFIX + keyId;
    KeyStore ks = KeyStore.getInstance(KEYSTORE);
    ks.load(null);
    KeyPairGenerator kpg = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE);

    boolean createdNew = !ks.containsAlias(alias);
    if (createdNew) {
      boolean strongBoxOk = false;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        try {
          KeyGenParameterSpec sb = new KeyGenParameterSpec.Builder(
              alias, KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY)
              .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
              .setDigests(KeyProperties.DIGEST_SHA256)
              .setUserAuthenticationRequired(true)
              .setIsStrongBoxBacked(true)
              .build();
          kpg.initialize(sb);
          kpg.generateKeyPair();
          strongBoxOk = true;
        } catch (Exception ignored) {
          strongBoxOk = false;
        }
      }
      if (!strongBoxOk) {
        KeyGenParameterSpec tee = new KeyGenParameterSpec.Builder(
            alias, KeyProperties.PURPOSE_SIGN | KeyProperties.PURPOSE_VERIFY)
            .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .setUserAuthenticationRequired(true)
            .build();
        kpg.initialize(tee);
        kpg.generateKeyPair();
      }
    }

    PrivateKey priv = (PrivateKey) ks.getKey(alias, null);
    ECPublicKey pub = (ECPublicKey) ks.getCertificate(alias).getPublicKey();
    KeyFactory kf = KeyFactory.getInstance(priv.getAlgorithm(), KEYSTORE);
    KeyInfo info = kf.getKeySpec(priv, KeyInfo.class);
    boolean hw = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
        ? info.getSecurityLevel() == KeyProperties.SECURITY_LEVEL_STRONGBOX
            || info.getSecurityLevel() == KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT
        : info.isInsideSecureHardware();
    if (createdNew && !hw) {
      ks.deleteEntry(alias);
      return null;
    }

    ECPoint pt = pub.getW();
    byte[] x = toFixed32(pt.getAffineX());
    byte[] y = toFixed32(pt.getAffineY());
    byte[] out = new byte[66];
    out[0] = (byte) (hw ? 1 : 0);
    out[1] = 0x04;
    System.arraycopy(x, 0, out, 2, 32);
    System.arraycopy(y, 0, out, 34, 32);
    return out;
  }

  /**
   * Sign `msg` with SHA256withECDSA gated by interactive BiometricPrompt (CryptoObject).
   * Returns DER signature bytes only after user biometric confirmation succeeds;
   * returns null on cancel, error, timeout, or headless execution without an Activity.
   */
  public static byte[] signP256Es256(Context ctx, String keyId, String prompt, byte[] msg) throws Exception {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
      return null;
    }
    Activity activity = resolveActivity(ctx);
    if (activity == null) {
      // Honest refusal: never bypass user-presence prompt when running headless.
      return null;
    }
    KeyStore ks = KeyStore.getInstance(KEYSTORE);
    ks.load(null);
    PrivateKey priv = (PrivateKey) ks.getKey(ALIAS_PREFIX + keyId, null);
    if (priv == null) return null;

    Signature sig = Signature.getInstance("SHA256withECDSA");
    sig.initSign(priv);

    CountDownLatch latch = new CountDownLatch(1);
    AtomicReference<byte[]> resultSig = new AtomicReference<>(null);
    CancellationSignal cancelSignal = new CancellationSignal();

    String title = "Confirm Approval";
    String subtitle = (prompt != null && !prompt.isEmpty()) ? prompt : "Verify identity to sign approval";

    BiometricPrompt.AuthenticationCallback cb = new BiometricPrompt.AuthenticationCallback() {
      @Override
      public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
        try {
          BiometricPrompt.CryptoObject co = result.getCryptoObject();
          Signature unlocked = (co != null) ? co.getSignature() : null;
          if (unlocked != null) {
            unlocked.update(msg);
            resultSig.set(unlocked.sign());
          }
        } catch (Exception ignored) {
          resultSig.set(null);
        } finally {
          latch.countDown();
        }
      }

      @Override
      public void onAuthenticationError(int errorCode, CharSequence errString) {
        resultSig.set(null);
        latch.countDown();
      }

      @Override
      public void onAuthenticationFailed() {
        // User may retry; latch releases on terminal success, error, or cancel.
      }
    };

    BiometricPrompt bp = new BiometricPrompt.Builder(activity)
        .setTitle(title)
        .setSubtitle(subtitle)
        .setNegativeButton("Cancel", sAuthExecutor, (DialogInterface dialog, int which) -> {
          cancelSignal.cancel();
          resultSig.set(null);
          latch.countDown();
        })
        .build();

    activity.runOnUiThread(() ->
        bp.authenticate(new BiometricPrompt.CryptoObject(sig), cancelSignal, sAuthExecutor, cb));

    if (!latch.await(AUTH_TIMEOUT_SEC, TimeUnit.SECONDS)) {
      cancelSignal.cancel();
      return null;
    }
    return resultSig.get();
  }

  public static final int REQ_SCAN_QR = 0x4D4C;
  public static final int RESULT_PERMISSION_DENIED = 1002;
  public static final String ERR_PERMISSION_DENIED = "__MLK_ERR_PERMISSION__";
  public static final String EXTRA_SCAN_RESULT = "SCAN_RESULT";
  private static volatile CountDownLatch sScanLatch = null;
  private static volatile String sScanResult = null;
  private static volatile boolean sScanResultDelivered = false;

  /**
   * Launch the built-in Camera2 + quirc QrScanActivity (zero external scanner app dependency).
   * Waits until QrScanActivity returns a result or the user cancels/navigates back (no 60s cutoff).
   * Returns null honestly when headless or lacking a camera;
   * returns ERR_PERMISSION_DENIED when the user denies CAMERA permission;
   * returns empty string "" when cancelled by the user; returns scanned UTF-8 payload otherwise.
   */
  public static String scanQr(Context ctx) {
    Activity activity = resolveActivity(ctx);
    if (activity == null) {
      return null;
    }
    PackageManager pm = activity.getPackageManager();
    if (pm != null && !pm.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
      return null;
    }
    Intent scanIntent = new Intent(activity, QrScanActivity.class);
    CountDownLatch latch = new CountDownLatch(1);
    sScanResult = "";
    sScanResultDelivered = false;
    sScanLatch = latch;
    activity.runOnUiThread(() -> {
      try {
        activity.startActivityForResult(scanIntent, REQ_SCAN_QR);
      } catch (Exception ignored) {
        sScanResult = null;
        sScanResultDelivered = true;
        latch.countDown();
      }
    });
    try {
      latch.await();
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      return "";
    } finally {
      sScanLatch = null;
    }
    return sScanResult;
  }

  /** Forwarded by the host Activity's onActivityResult for REQ_SCAN_QR. */
  public static void onScanActivityResult(int requestCode, int resultCode, Intent data) {
    if (requestCode != REQ_SCAN_QR) return;
    CountDownLatch latch = sScanLatch;
    if (latch == null) return;
    if (resultCode == Activity.RESULT_OK && data != null) {
      String contents = data.getStringExtra(EXTRA_SCAN_RESULT);
      sScanResult = (contents != null) ? contents : "";
    } else if (resultCode == RESULT_PERMISSION_DENIED) {
      sScanResult = ERR_PERMISSION_DENIED;
    } else {
      sScanResult = "";
    }
    sScanResultDelivered = true;
    latch.countDown();
  }

  /** Safety release invoked from QrScanActivity.onDestroy() so an unexpected teardown never hangs scanQr(). */
  public static void onScanActivityDestroyed() {
    CountDownLatch latch = sScanLatch;
    if (latch != null && !sScanResultDelivered) {
      sScanResult = "";
      sScanResultDelivered = true;
      latch.countDown();
    }
  }
}

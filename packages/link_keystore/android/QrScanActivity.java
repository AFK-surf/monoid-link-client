package dev.monoid.link;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.ImageFormat;
import android.graphics.Matrix;
import android.graphics.RectF;
import android.graphics.SurfaceTexture;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.Image;
import android.media.ImageReader;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.util.Size;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.Surface;
import android.view.TextureView;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.nio.ByteBuffer;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Built-in Camera2 + ImageReader YUV-luma QR scanner backed by pure C99 quirc via JNI.
 * Zero external scanner app dependency.
 */
public final class QrScanActivity extends Activity {
  private static final int REQ_CAMERA = 0x4D4E;
  private static final String DENIED_TEXT =
      "需要相机权限才能扫码，请在系统设置中开启，或返回手动输入短码";

  private TextureView mPreview;
  private TextView mStatusLabel;
  private LinearLayout mDeniedBox;
  private HandlerThread mCamThread;
  private Handler mCamHandler;
  private CameraDevice mCamera;
  private CameraCaptureSession mSession;
  private ImageReader mReader;
  private Size mPreviewSize;
  private int mSensorOrientation = 0;
  private final AtomicBoolean mFinished = new AtomicBoolean(false);
  private final AtomicBoolean mDecoding = new AtomicBoolean(false);
  private volatile boolean mPermissionDenied = false;

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);

    FrameLayout root = new FrameLayout(this);
    root.setBackgroundColor(Color.BLACK);

    mPreview = new TextureView(this);
    root.addView(mPreview, new FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

    LinearLayout topBar = new LinearLayout(this);
    topBar.setOrientation(LinearLayout.HORIZONTAL);
    topBar.setGravity(Gravity.CENTER_VERTICAL);
    int pad = dp(16);
    topBar.setPadding(pad, dp(40), pad, pad);
    topBar.setBackgroundColor(0x66000000);

    Button cancelBtn = new Button(this);
    cancelBtn.setText("取消");
    cancelBtn.setTextColor(Color.WHITE);
    cancelBtn.setBackgroundColor(Color.TRANSPARENT);
    cancelBtn.setOnClickListener(v -> finishWithResult(RESULT_CANCELED, null));
    topBar.addView(cancelBtn);

    TextView title = new TextView(this);
    title.setText("扫描配对二维码");
    title.setTextColor(Color.WHITE);
    title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
    title.setGravity(Gravity.CENTER);
    LinearLayout.LayoutParams titleLp = new LinearLayout.LayoutParams(
        0, LinearLayout.LayoutParams.WRAP_CONTENT, 1.0f);
    topBar.addView(title, titleLp);

    View spacer = new View(this);
    topBar.addView(spacer, new LinearLayout.LayoutParams(dp(48), dp(1)));
    root.addView(topBar, new FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP));

    mStatusLabel = new TextView(this);
    mStatusLabel.setText("对准对方的二维码即可自动识别");
    mStatusLabel.setTextColor(Color.WHITE);
    mStatusLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
    mStatusLabel.setGravity(Gravity.CENTER);
    mStatusLabel.setPadding(pad, dp(12), pad, dp(48));
    root.addView(mStatusLabel, new FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM));

    mDeniedBox = new LinearLayout(this);
    mDeniedBox.setOrientation(LinearLayout.VERTICAL);
    mDeniedBox.setGravity(Gravity.CENTER);
    mDeniedBox.setBackgroundColor(0xFF14161A);
    mDeniedBox.setPadding(dp(28), dp(28), dp(28), dp(28));
    mDeniedBox.setVisibility(View.GONE);

    TextView deniedMsg = new TextView(this);
    deniedMsg.setText(DENIED_TEXT);
    deniedMsg.setTextColor(Color.WHITE);
    deniedMsg.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
    deniedMsg.setGravity(Gravity.CENTER);
    mDeniedBox.addView(deniedMsg, new LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

    Button backBtn = new Button(this);
    backBtn.setText("返回");
    LinearLayout.LayoutParams backLp = new LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
    backLp.topMargin = dp(20);
    backBtn.setOnClickListener(v -> finishWithResult(KeystoreBridge.RESULT_PERMISSION_DENIED, null));
    mDeniedBox.addView(backBtn, backLp);

    root.addView(mDeniedBox, new FrameLayout.LayoutParams(
        FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

    setContentView(root);
    ensureCameraPermissionAndStart();
  }

  private int dp(int v) {
    return (int) TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics());
  }

  private void ensureCameraPermissionAndStart() {
    if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
      mPermissionDenied = false;
      mDeniedBox.setVisibility(View.GONE);
      startPreviewWhenReady();
    } else {
      requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAMERA);
    }
  }

  @Override
  public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    if (requestCode != REQ_CAMERA) return;
    if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
      mPermissionDenied = false;
      mDeniedBox.setVisibility(View.GONE);
      startPreviewWhenReady();
    } else {
      mPermissionDenied = true;
      mDeniedBox.setVisibility(View.VISIBLE);
      mPreview.setVisibility(View.GONE);
      mStatusLabel.setVisibility(View.GONE);
    }
  }

  @Override
  @SuppressWarnings("deprecation")
  public void onBackPressed() {
    if (mPermissionDenied) {
      finishWithResult(KeystoreBridge.RESULT_PERMISSION_DENIED, null);
    } else {
      finishWithResult(RESULT_CANCELED, null);
    }
  }

  private void startPreviewWhenReady() {
    if (mPreview.isAvailable()) {
      openCamera();
      return;
    }
    mPreview.setSurfaceTextureListener(new TextureView.SurfaceTextureListener() {
      @Override
      public void onSurfaceTextureAvailable(SurfaceTexture surface, int width, int height) {
        configureTransform(width, height);
        openCamera();
      }

      @Override
      public void onSurfaceTextureSizeChanged(SurfaceTexture surface, int width, int height) {
        configureTransform(width, height);
      }

      @Override
      public boolean onSurfaceTextureDestroyed(SurfaceTexture surface) {
        closeCamera();
        return true;
      }

      @Override
      public void onSurfaceTextureUpdated(SurfaceTexture surface) {}
    });
  }

  private void startCamThread() {
    if (mCamThread == null) {
      mCamThread = new HandlerThread("monoid-qr-cam");
      mCamThread.start();
      mCamHandler = new Handler(mCamThread.getLooper());
    }
  }

  private void stopCamThread() {
    if (mCamThread != null) {
      mCamThread.quitSafely();
      try {
        mCamThread.join(500);
      } catch (InterruptedException ignored) {
        Thread.currentThread().interrupt();
      }
      mCamThread = null;
      mCamHandler = null;
    }
  }

  private Size pickCaptureSize(CameraCharacteristics chars) {
    StreamConfigurationMap map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
    if (map == null) return new Size(640, 480);
    Size[] sizes = map.getOutputSizes(ImageFormat.YUV_420_888);
    if (sizes == null || sizes.length == 0) return new Size(640, 480);
    Size best = sizes[0];
    int bestDiff = Integer.MAX_VALUE;
    for (Size s : sizes) {
      if (s.getWidth() > 1280 || s.getHeight() > 1280) continue;
      int diff = Math.abs(s.getWidth() - 640) + Math.abs(s.getHeight() - 480);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = s;
      }
    }
    return best;
  }

  private void openCamera() {
    if (mFinished.get() || mCamera != null) return;
    if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return;
    startCamThread();
    try {
      CameraManager mgr = (CameraManager) getSystemService(Context.CAMERA_SERVICE);
      if (mgr == null) {
        finishWithResult(RESULT_CANCELED, null);
        return;
      }
      String[] ids = mgr.getCameraIdList();
      if (ids == null || ids.length == 0) {
        runOnUiThread(() -> mStatusLabel.setText("未检测到可用相机，请返回输入短码"));
        return;
      }
      String chosenId = ids[0];
      for (String id : ids) {
        CameraCharacteristics c = mgr.getCameraCharacteristics(id);
        Integer facing = c.get(CameraCharacteristics.LENS_FACING);
        if (facing != null && facing == CameraCharacteristics.LENS_FACING_BACK) {
          chosenId = id;
          break;
        }
      }
      CameraCharacteristics chosenChars = mgr.getCameraCharacteristics(chosenId);
      Integer sensorOrient = chosenChars.get(CameraCharacteristics.SENSOR_ORIENTATION);
      mSensorOrientation = (sensorOrient != null) ? sensorOrient : 0;
      Size capSize = pickCaptureSize(chosenChars);
      mPreviewSize = capSize;
      runOnUiThread(() -> configureTransform(mPreview.getWidth(), mPreview.getHeight()));
      mReader = ImageReader.newInstance(capSize.getWidth(), capSize.getHeight(), ImageFormat.YUV_420_888, 2);
      mReader.setOnImageAvailableListener(this::onFrameAvailable, mCamHandler);

      mgr.openCamera(chosenId, new CameraDevice.StateCallback() {
        @Override
        public void onOpened(CameraDevice camera) {
          if (mFinished.get()) {
            camera.close();
            return;
          }
          mCamera = camera;
          startCaptureSession(capSize);
        }

        @Override
        public void onDisconnected(CameraDevice camera) {
          camera.close();
          if (mCamera == camera) mCamera = null;
        }

        @Override
        public void onError(CameraDevice camera, int error) {
          camera.close();
          if (mCamera == camera) mCamera = null;
          runOnUiThread(() -> mStatusLabel.setText("相机启动失败（错误 " + error + "），请返回输入短码"));
        }
      }, mCamHandler);
    } catch (Exception e) {
      runOnUiThread(() -> mStatusLabel.setText("无法打开相机，请返回输入短码"));
    }
  }

  @SuppressWarnings("deprecation")
  private int currentDisplayRotationDeg() {
    int rot = Surface.ROTATION_0;
    try {
      if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R && getDisplay() != null) {
        rot = getDisplay().getRotation();
      } else if (getWindowManager() != null && getWindowManager().getDefaultDisplay() != null) {
        rot = getWindowManager().getDefaultDisplay().getRotation();
      }
    } catch (Exception ignored) {
      rot = Surface.ROTATION_0;
    }
    if (rot == Surface.ROTATION_90) return 90;
    if (rot == Surface.ROTATION_180) return 180;
    if (rot == Surface.ROTATION_270) return 270;
    return 0;
  }

  private void configureTransform(int viewWidth, int viewHeight) {
    if (mPreview == null || mPreviewSize == null || viewWidth <= 0 || viewHeight <= 0) {
      return;
    }
    int displayDeg = currentDisplayRotationDeg();
    // Relative rotation from sensor orientation to upright screen orientation.
    int rotDeg = (mSensorOrientation - displayDeg + 360) % 360;
    // TextureView default buffer uses sensor raw size stretched to viewWidth x viewHeight.
    float bufW = mPreviewSize.getWidth();
    float bufH = mPreviewSize.getHeight();
    boolean swapped = (rotDeg == 90 || rotDeg == 270);
    float contentW = swapped ? bufH : bufW;
    float contentH = swapped ? bufW : bufH;
    // Compute aspect-preserving center-crop scale relative to the un-stretched rotated content.
    float scale = Math.max(viewWidth / contentW, viewHeight / contentH);
    float drawW = contentW * scale;
    float drawH = contentH * scale;

    Matrix matrix = new Matrix();
    RectF viewRect = new RectF(0, 0, viewWidth, viewHeight);
    float cx = viewRect.centerX();
    float cy = viewRect.centerY();

    if (displayDeg == 90 || displayDeg == 270) {
      // Undo TextureView's implicit landscape stretch, rotate into display coords, and center-crop.
      boolean sensorSwapped = (mSensorOrientation == 90 || mSensorOrientation == 270);
      RectF bufRect = sensorSwapped ? new RectF(0, 0, bufH, bufW) : new RectF(0, 0, bufW, bufH);
      bufRect.offset(cx - bufRect.centerX(), cy - bufRect.centerY());
      matrix.setRectToRect(viewRect, bufRect, Matrix.ScaleToFit.FILL);
      matrix.postScale(scale, scale, cx, cy);
      matrix.postRotate(displayDeg == 90 ? -90f : 90f, cx, cy);
    } else {
      // Portrait (or upside-down): TextureView already rotates the sensor buffer upright;
      // scale along X/Y to restore true content aspect ratio and center-crop without distortion.
      float sx = drawW / viewWidth;
      float sy = drawH / viewHeight;
      matrix.postScale(sx, sy, cx, cy);
      if (displayDeg == 180) {
        matrix.postRotate(180f, cx, cy);
      }
    }
    mPreview.setTransform(matrix);
  }

  private void startCaptureSession(Size capSize) {
    try {
      SurfaceTexture st = mPreview.getSurfaceTexture();
      if (st == null || mCamera == null || mReader == null) return;
      st.setDefaultBufferSize(capSize.getWidth(), capSize.getHeight());
      Surface previewSurface = new Surface(st);
      Surface readerSurface = mReader.getSurface();
      final CaptureRequest.Builder req = mCamera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
      req.addTarget(previewSurface);
      req.addTarget(readerSurface);
      req.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);

      mCamera.createCaptureSession(
          Arrays.asList(previewSurface, readerSurface),
          new CameraCaptureSession.StateCallback() {
            @Override
            public void onConfigured(CameraCaptureSession session) {
              if (mFinished.get() || mCamera == null) {
                session.close();
                return;
              }
              mSession = session;
              try {
                session.setRepeatingRequest(req.build(), null, mCamHandler);
              } catch (Exception ignored) {}
            }

            @Override
            public void onConfigureFailed(CameraCaptureSession session) {
              runOnUiThread(() -> mStatusLabel.setText("相机预览配置失败，请返回输入短码"));
            }
          },
          mCamHandler);
    } catch (Exception ignored) {}
  }

  private void onFrameAvailable(ImageReader reader) {
    Image image = null;
    try {
      image = reader.acquireLatestImage();
      if (image == null || mFinished.get() || !mDecoding.compareAndSet(false, true)) {
        return;
      }
      int w = image.getWidth();
      int h = image.getHeight();
      Image.Plane yPlane = image.getPlanes()[0];
      ByteBuffer buf = yPlane.getBuffer();
      int rowStride = yPlane.getRowStride();
      int pixelStride = yPlane.getPixelStride();
      byte[] luma = new byte[w * h];
      if (pixelStride == 1 && rowStride == w) {
        buf.get(luma, 0, w * h);
      } else {
        byte[] rowBuf = new byte[rowStride];
        for (int y = 0; y < h; y++) {
          int pos = y * rowStride;
          buf.position(pos);
          int take = Math.min(rowStride, buf.remaining());
          buf.get(rowBuf, 0, take);
          int dstOff = y * w;
          for (int x = 0; x < w; x++) {
            int srcIdx = x * pixelStride;
            luma[dstOff + x] = (srcIdx < take) ? rowBuf[srcIdx] : 0;
          }
        }
      }
      String decoded = KeystoreBridge.nativeDecodeQrLuma(luma, w, h);
      if (decoded != null && !decoded.isEmpty()) {
        runOnUiThread(() -> finishWithResult(RESULT_OK, decoded));
      }
    } catch (Throwable ignored) {
    } finally {
      if (image != null) {
        try {
          image.close();
        } catch (Exception ignored) {}
      }
      mDecoding.set(false);
    }
  }

  private void closeCamera() {
    if (mSession != null) {
      try {
        mSession.close();
      } catch (Exception ignored) {}
      mSession = null;
    }
    if (mCamera != null) {
      try {
        mCamera.close();
      } catch (Exception ignored) {}
      mCamera = null;
    }
    if (mReader != null) {
      try {
        mReader.close();
      } catch (Exception ignored) {}
      mReader = null;
    }
  }

  private void finishWithResult(int resultCode, String payload) {
    if (!mFinished.compareAndSet(false, true)) return;
    closeCamera();
    Intent data = new Intent();
    if (payload != null) {
      data.putExtra(KeystoreBridge.EXTRA_SCAN_RESULT, payload);
    }
    setResult(resultCode, data);
    finish();
  }

  @Override
  protected void onResume() {
    super.onResume();
    if (!mFinished.get()
        && !mPermissionDenied
        && checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        && mPreview.isAvailable()) {
      openCamera();
    }
  }

  @Override
  protected void onPause() {
    closeCamera();
    super.onPause();
  }

  @Override
  protected void onDestroy() {
    closeCamera();
    stopCamThread();
    KeystoreBridge.onScanActivityDestroyed();
    super.onDestroy();
  }
}

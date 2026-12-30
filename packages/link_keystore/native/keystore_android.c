// Android NDK/JNI bridge for AndroidKeyStore (StrongBox / TEE) + BiometricPrompt.
// Companion Java helper: android/KeystoreBridge.java (`dev.monoid.link.KeystoreBridge`).
// Reports honest capabilities: returns MLK_KS_ERR_UNAVAILABLE until JNI VM + Activity
// are attached (never fakes hardware signing).
#include <jni.h>
#include <string.h>
#include <stdlib.h>
#include "keystore_common.h"

static JavaVM *g_jvm = NULL;
static jclass g_bridge_cls = NULL;
static jobject g_app_ctx = NULL;
/* 0 = unattached, 2 = attaching, 1 = attached (immutable for process lifetime). */
static int g_attached = 0;

JNIEXPORT void JNICALL
Java_dev_monoid_link_KeystoreBridge_nativeAttach(JNIEnv *env, jclass cls, jobject ctx) {
  if (__atomic_load_n(&g_attached, __ATOMIC_ACQUIRE) == 1) return;
  JavaVM *vm = NULL;
  if ((*env)->GetJavaVM(env, &vm) != JNI_OK) return;
  jclass bcls = (jclass)(*env)->NewGlobalRef(env, cls);
  if (!bcls) return;
  jobject actx = ctx ? (*env)->NewGlobalRef(env, ctx) : NULL;
  if (ctx && !actx) {
    (*env)->DeleteGlobalRef(env, bcls);
    return;
  }
  int expected = 0;
  if (!__atomic_compare_exchange_n(&g_attached, &expected, 2, 0, __ATOMIC_ACQ_REL, __ATOMIC_ACQUIRE)) {
    (*env)->DeleteGlobalRef(env, bcls);
    if (actx) (*env)->DeleteGlobalRef(env, actx);
    return;
  }
  g_jvm = vm;
  g_bridge_cls = bcls;
  g_app_ctx = actx;
  __atomic_store_n(&g_attached, 1, __ATOMIC_RELEASE);
}

/* The VM `nativeAttach` was told, for secret_android.c. */
JavaVM *mlk_android_vm(void) {
  return __atomic_load_n(&g_attached, __ATOMIC_ACQUIRE) == 1 ? g_jvm : NULL;
}

static JNIEnv *mlk_jni_env(int *out_detach) {
  *out_detach = 0;
  if (__atomic_load_n(&g_attached, __ATOMIC_ACQUIRE) != 1 || !g_jvm || !g_bridge_cls) return NULL;
  JNIEnv *env = NULL;
  jint st = (*g_jvm)->GetEnv(g_jvm, (void **)&env, JNI_VERSION_1_6);
  if (st == JNI_EDETACHED) {
    if ((*g_jvm)->AttachCurrentThread(g_jvm, &env, NULL) != JNI_OK) return NULL;
    *out_detach = 1;
  } else if (st != JNI_OK) {
    return NULL;
  }
  return env;
}

static jstring mlk_jstr_len(JNIEnv *env, const char *s, int64_t len) {
  if (!s || len <= 0) return (*env)->NewStringUTF(env, "");
  char *buf = (char *)malloc((size_t)len + 1);
  if (!buf) return NULL;
  memcpy(buf, s, (size_t)len);
  buf[len] = '\0';
  jstring j = (*env)->NewStringUTF(env, buf);
  free(buf);
  return j;
}

int32_t mlk_ks_platform_id(void) {
  return MLK_PLAT_ANDROID;
}

int32_t mlk_ks_hw_presence(void) {
  return MLK_HW_STRONGBOX_TEE;
}

int32_t mlk_ks_capabilities(int32_t *out_hw_backed, int32_t *out_biometric) {
  if (out_hw_backed) *out_hw_backed = 0;
  if (out_biometric) *out_biometric = 0;
  int detach = 0;
  JNIEnv *env = mlk_jni_env(&detach);
  if (!env) return MLK_KS_OK;

  jmethodID mid = (*env)->GetStaticMethodID(
      env, g_bridge_cls, "capabilities", "(Landroid/content/Context;)I");
  if (mid) {
    jint flags = (*env)->CallStaticIntMethod(env, g_bridge_cls, mid, g_app_ctx);
    if ((*env)->ExceptionCheck(env)) {
      (*env)->ExceptionClear(env);
    } else {
      if (out_hw_backed) *out_hw_backed = (flags & 1) ? 1 : 0;
      if (out_biometric) *out_biometric = (flags & 2) ? 1 : 0;
    }
  }
  if (detach) (*g_jvm)->DetachCurrentThread(g_jvm);
  return MLK_KS_OK;
}

int32_t mlk_ks_generate_p256(
    const char *key_id,
    int64_t key_id_len,
    uint8_t *out_pub,
    int64_t out_pub_cap,
    int32_t *out_hw_used) {
  if (!key_id || key_id_len <= 0 || !out_pub || out_pub_cap < MLK_P256_PUB_LEN) {
    return MLK_KS_ERR_BAD_ARG;
  }
  int detach = 0;
  JNIEnv *env = mlk_jni_env(&detach);
  if (!env) return MLK_KS_ERR_UNAVAILABLE;

  int32_t rc = MLK_KS_ERR_INTERNAL;
  jmethodID mid = (*env)->GetStaticMethodID(
      env, g_bridge_cls, "generateP256", "(Ljava/lang/String;)[B");
  jstring jkey = mlk_jstr_len(env, key_id, key_id_len);
  if (mid && jkey) {
    jbyteArray arr = (jbyteArray)(*env)->CallStaticObjectMethod(env, g_bridge_cls, mid, jkey);
    if ((*env)->ExceptionCheck(env)) {
      (*env)->ExceptionClear(env);
      rc = MLK_KS_ERR_INTERNAL;
    } else if (arr) {
      jsize n = (*env)->GetArrayLength(env, arr);
      if (n == MLK_P256_PUB_LEN + 1) {
        // Leading byte: 1 if StrongBox/TEE hardware-backed, 0 otherwise.
        uint8_t tmp[MLK_P256_PUB_LEN + 1];
        (*env)->GetByteArrayRegion(env, arr, 0, n, (jbyte *)tmp);
        if (out_hw_used) *out_hw_used = tmp[0] ? 1 : 0;
        memcpy(out_pub, tmp + 1, MLK_P256_PUB_LEN);
        rc = MLK_KS_OK;
      }
      (*env)->DeleteLocalRef(env, arr);
    }
  }
  if (jkey) (*env)->DeleteLocalRef(env, jkey);
  if (detach) (*g_jvm)->DetachCurrentThread(g_jvm);
  return rc;
}

int32_t mlk_ks_sign_p256_es256(
    const char *key_id,
    int64_t key_id_len,
    const char *prompt,
    int64_t prompt_len,
    const uint8_t *msg,
    int64_t msg_len,
    uint8_t *out_sig,
    int64_t out_sig_cap) {
  if (!key_id || key_id_len <= 0 || !msg || msg_len < 0 || !out_sig || out_sig_cap < MLK_P256_SIG_LEN) {
    return MLK_KS_ERR_BAD_ARG;
  }
  int detach = 0;
  JNIEnv *env = mlk_jni_env(&detach);
  if (!env) return MLK_KS_ERR_UNAVAILABLE;

  int32_t rc = MLK_KS_ERR_INTERNAL;
  jmethodID mid = (*env)->GetStaticMethodID(
      env, g_bridge_cls, "signP256Es256", "(Landroid/content/Context;Ljava/lang/String;Ljava/lang/String;[B)[B");
  jstring jkey = mlk_jstr_len(env, key_id, key_id_len);
  jstring jprompt = mlk_jstr_len(env, prompt, prompt_len);
  jbyteArray jmsg = (*env)->NewByteArray(env, (jsize)msg_len);
  if (mid && jkey && jprompt && jmsg) {
    if (msg_len > 0) (*env)->SetByteArrayRegion(env, jmsg, 0, (jsize)msg_len, (const jbyte *)msg);
    jbyteArray der = (jbyteArray)(*env)->CallStaticObjectMethod(
        env, g_bridge_cls, mid, g_app_ctx, jkey, jprompt, jmsg);
    if ((*env)->ExceptionCheck(env)) {
      (*env)->ExceptionClear(env);
      rc = MLK_KS_ERR_AUTH_FAILED;
    } else if (der) {
      jsize n = (*env)->GetArrayLength(env, der);
      if (n > 0 && n <= 128) {
        uint8_t der_buf[128];
        (*env)->GetByteArrayRegion(env, der, 0, n, (jbyte *)der_buf);
        rc = mlk_der_to_p1363_p256(der_buf, (size_t)n, out_sig);
      }
      (*env)->DeleteLocalRef(env, der);
    } else {
      rc = MLK_KS_ERR_CANCELLED;
    }
  }
  if (jmsg) (*env)->DeleteLocalRef(env, jmsg);
  if (jprompt) (*env)->DeleteLocalRef(env, jprompt);
  if (jkey) (*env)->DeleteLocalRef(env, jkey);
  if (detach) (*g_jvm)->DetachCurrentThread(g_jvm);
  return rc;
}

static const char *MLK_ERR_PERMISSION_SENTINEL = "__MLK_ERR_PERMISSION__";

JNIEXPORT jstring JNICALL
Java_dev_monoid_link_KeystoreBridge_nativeDecodeQrLuma(
    JNIEnv *env,
    jclass cls,
    jbyteArray luma,
    jint width,
    jint height) {
  (void)cls;
  if (!luma || width <= 0 || height <= 0) {
    return NULL;
  }
  jsize n = (*env)->GetArrayLength(env, luma);
  int64_t need = (int64_t)width * (int64_t)height;
  if (need <= 0 || (int64_t)n < need) {
    return NULL;
  }
  jbyte *bytes = (*env)->GetByteArrayElements(env, luma, NULL);
  if (!bytes) {
    return NULL;
  }
  char out_buf[2049];
  int64_t out_len = 0;
  int32_t rc = mlk_qr_decode_luma(
      (const uint8_t *)bytes, (int32_t)width, (int32_t)height, (int32_t)width, out_buf, 2048, &out_len);
  (*env)->ReleaseByteArrayElements(env, luma, bytes, JNI_ABORT);
  if (rc != MLK_KS_OK || out_len <= 0 || out_len > 2048) {
    return NULL;
  }
  out_buf[out_len] = '\0';
  return (*env)->NewStringUTF(env, out_buf);
}

int32_t mlk_ks_scan_qr(char *out_buf, int64_t out_cap, int64_t *out_len) {
  if (!out_buf || out_cap <= 0 || !out_len) {
    return MLK_KS_ERR_BAD_ARG;
  }
  *out_len = 0;
  int detach = 0;
  JNIEnv *env = mlk_jni_env(&detach);
  if (!env) return MLK_KS_ERR_UNAVAILABLE;

  int32_t rc = MLK_KS_ERR_UNAVAILABLE;
  jmethodID mid = (*env)->GetStaticMethodID(
      env, g_bridge_cls, "scanQr", "(Landroid/content/Context;)Ljava/lang/String;");
  if (mid) {
    jstring res = (jstring)(*env)->CallStaticObjectMethod(env, g_bridge_cls, mid, g_app_ctx);
    if ((*env)->ExceptionCheck(env)) {
      (*env)->ExceptionClear(env);
      rc = MLK_KS_ERR_UNAVAILABLE;
    } else if (res) {
      jsize ulen = (*env)->GetStringUTFLength(env, res);
      if (ulen == 0) {
        rc = MLK_KS_ERR_CANCELLED;
      } else {
        const char *utf = (*env)->GetStringUTFChars(env, res, NULL);
        if (utf) {
          if (strcmp(utf, MLK_ERR_PERMISSION_SENTINEL) == 0) {
            rc = MLK_KS_ERR_PERMISSION;
          } else if ((int64_t)ulen <= out_cap) {
            memcpy(out_buf, utf, (size_t)ulen);
            *out_len = (int64_t)ulen;
            rc = MLK_KS_OK;
          } else {
            rc = MLK_KS_ERR_INTERNAL;
          }
          (*env)->ReleaseStringUTFChars(env, res, utf);
        }
      }
      (*env)->DeleteLocalRef(env, res);
    } else {
      rc = MLK_KS_ERR_UNAVAILABLE;
    }
  }
  if (detach) (*g_jvm)->DetachCurrentThread(g_jvm);
  return rc;
}

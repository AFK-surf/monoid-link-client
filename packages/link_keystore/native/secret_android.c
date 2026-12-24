// Android: the key sealed with AES-GCM by a Keystore key of its own (secret_store.h), `iv[12] || sealed[48]`.
//
// Every class used is the system's, so this needs no Java of the app's: only the process's VM, from
// `KeystoreBridge.nativeAttach` or from invar's host (`mb_android_vm`), whichever there is. With neither, the store
// can't be opened.
#include <jni.h>
#include <string.h>
#include "secret_store.h"

JavaVM *mlk_android_vm(void);
JavaVM *mb_android_vm(void) __attribute__((weak));

#define MLK_IV_LEN 12
#define MLK_SEALED_LEN (MLK_SECRET_KEY_LEN + 16)
#define MLK_ENCRYPT 1
#define MLK_DECRYPT 2

typedef struct {
  JavaVM *vm;
  JNIEnv *env;
  int attached;
  int framed;
} mlk_scope;

static int mlk_enter(mlk_scope *s) {
  memset(s, 0, sizeof *s);
  s->vm = mlk_android_vm();
  if (!s->vm && mb_android_vm) s->vm = mb_android_vm();
  if (!s->vm) return 0;
  jint st = (*s->vm)->GetEnv(s->vm, (void **)&s->env, JNI_VERSION_1_6);
  if (st == JNI_EDETACHED) {
    if ((*s->vm)->AttachCurrentThread(s->vm, &s->env, NULL) != JNI_OK) return 0;
    s->attached = 1;
  } else if (st != JNI_OK) {
    return 0;
  }
  if ((*s->env)->PushLocalFrame(s->env, 48) != 0) {
    (*s->env)->ExceptionClear(s->env);
    return 0;
  }
  s->framed = 1;
  return 1;
}

static void mlk_leave(mlk_scope *s) {
  if (s->framed) {
    if ((*s->env)->ExceptionCheck(s->env)) (*s->env)->ExceptionClear(s->env);
    (*s->env)->PopLocalFrame(s->env, NULL);
  }
  if (s->attached) (*s->vm)->DetachCurrentThread(s->vm);
}

// Each answers NULL with the exception still pending when the call threw, and does nothing when one was pending already:
// JNI allows almost no call then, so a step that failed ends all that follow it.
static int mlk_threw(JNIEnv *e) { return (*e)->ExceptionCheck(e); }

static jstring mlk_str(JNIEnv *e, const char *text) { return mlk_threw(e) ? NULL : (*e)->NewStringUTF(e, text); }

static jbyteArray mlk_bytes(JNIEnv *e, const uint8_t *in, jsize n) {
  jbyteArray arr = mlk_threw(e) ? NULL : (*e)->NewByteArray(e, n);
  if (arr) (*e)->SetByteArrayRegion(e, arr, 0, n, (const jbyte *)in);
  return arr;
}

static jobject mlk_static(JNIEnv *e, const char *cls, const char *name, const char *sig, jvalue *args) {
  jclass c = mlk_threw(e) ? NULL : (*e)->FindClass(e, cls);
  jmethodID m = c ? (*e)->GetStaticMethodID(e, c, name, sig) : NULL;
  jobject r = m ? (*e)->CallStaticObjectMethodA(e, c, m, args) : NULL;
  return mlk_threw(e) ? NULL : r;
}

static jobject mlk_new(JNIEnv *e, const char *cls, const char *sig, jvalue *args) {
  jclass c = mlk_threw(e) ? NULL : (*e)->FindClass(e, cls);
  jmethodID m = c ? (*e)->GetMethodID(e, c, "<init>", sig) : NULL;
  jobject r = m ? (*e)->NewObjectA(e, c, m, args) : NULL;
  return mlk_threw(e) ? NULL : r;
}

static jmethodID mlk_method(JNIEnv *e, const char *cls, const char *name, const char *sig) {
  jclass c = mlk_threw(e) ? NULL : (*e)->FindClass(e, cls);
  return c ? (*e)->GetMethodID(e, c, name, sig) : NULL;
}

static jobject mlk_call(JNIEnv *e, jobject o, const char *cls, const char *name, const char *sig, jvalue *args) {
  jmethodID m = o ? mlk_method(e, cls, name, sig) : NULL;
  jobject r = m ? (*e)->CallObjectMethodA(e, o, m, args) : NULL;
  return mlk_threw(e) ? NULL : r;
}

static int mlk_run(JNIEnv *e, jobject o, const char *cls, const char *name, const char *sig, jvalue *args) {
  jmethodID m = o ? mlk_method(e, cls, name, sig) : NULL;
  if (!m) return 0;
  (*e)->CallVoidMethodA(e, o, m, args);
  return !mlk_threw(e);
}

static jstring mlk_alias(JNIEnv *e, const char *slot, int64_t slot_len) {
  char name[96];
  static const char prefix[] = "monoid.link.local.";
  size_t p = sizeof prefix - 1;
  memcpy(name, prefix, p);
  memcpy(name + p, slot, (size_t)slot_len);
  name[p + (size_t)slot_len] = 0;
  return mlk_str(e, name);
}

static jobject mlk_open_store(JNIEnv *e) {
  jvalue a[1] = {{.l = mlk_str(e, "AndroidKeyStore")}};
  jobject ks = mlk_static(e, "java/security/KeyStore", "getInstance", "(Ljava/lang/String;)Ljava/security/KeyStore;", a);
  jvalue none[1] = {{.l = NULL}};
  return mlk_run(e, ks, "java/security/KeyStore", "load", "(Ljava/security/KeyStore$LoadStoreParameter;)V", none) ? ks : NULL;
}

static jobject mlk_strings(JNIEnv *e, const char *one) {
  jstring only = mlk_str(e, one);
  jclass c = only ? (*e)->FindClass(e, "java/lang/String") : NULL;
  return c ? (*e)->NewObjectArray(e, 1, c, only) : NULL;
}

static jobject mlk_make_key(JNIEnv *e, jstring alias) {
#define SPEC "android/security/keystore/KeyGenParameterSpec"
#define BUILDER SPEC "$Builder"
  jvalue made[2] = {{.l = alias}, {.i = 3 /* encrypt, decrypt */}};
  jobject b = mlk_new(e, BUILDER, "(Ljava/lang/String;I)V", made);
  jvalue modes[1] = {{.l = mlk_strings(e, "GCM")}};
  b = mlk_call(e, b, BUILDER, "setBlockModes", "([Ljava/lang/String;)L" BUILDER ";", modes);
  if (!b) return NULL;
  jvalue pads[1] = {{.l = mlk_strings(e, "NoPadding")}};
  b = mlk_call(e, b, BUILDER, "setEncryptionPaddings", "([Ljava/lang/String;)L" BUILDER ";", pads);
  if (!b) return NULL;
  jvalue size[1] = {{.i = 256}};
  b = mlk_call(e, b, BUILDER, "setKeySize", "(I)L" BUILDER ";", size);
  if (!b) return NULL;
  jobject spec = mlk_call(e, b, BUILDER, "build", "()L" SPEC ";", NULL);
  if (!spec) return NULL;
  jvalue kind[2] = {{.l = mlk_str(e, "AES")}, {.l = mlk_str(e, "AndroidKeyStore")}};
  jobject g = mlk_static(e, "javax/crypto/KeyGenerator", "getInstance",
                         "(Ljava/lang/String;Ljava/lang/String;)Ljavax/crypto/KeyGenerator;", kind);
  jvalue with[1] = {{.l = spec}};
  if (!mlk_run(e, g, "javax/crypto/KeyGenerator", "init", "(Ljava/security/spec/AlgorithmParameterSpec;)V", with)) return NULL;
  return mlk_call(e, g, "javax/crypto/KeyGenerator", "generateKey", "()Ljavax/crypto/SecretKey;", NULL);
#undef BUILDER
#undef SPEC
}

static jobject mlk_cipher(JNIEnv *e) {
  jvalue a[1] = {{.l = mlk_str(e, "AES/GCM/NoPadding")}};
  return mlk_static(e, "javax/crypto/Cipher", "getInstance", "(Ljava/lang/String;)Ljavax/crypto/Cipher;", a);
}

static jbyteArray mlk_do_final(JNIEnv *e, jobject cipher, const uint8_t *in, jsize n) {
  jvalue a[1] = {{.l = mlk_bytes(e, in, n)}};
  return (jbyteArray)mlk_call(e, cipher, "javax/crypto/Cipher", "doFinal", "([B)[B", a);
}

static int mlk_take(JNIEnv *e, jbyteArray arr, uint8_t *out, jsize want) {
  if (mlk_threw(e) || !arr || (*e)->GetArrayLength(e, arr) != want) return 0;
  (*e)->GetByteArrayRegion(e, arr, 0, want, (jbyte *)out);
  return !mlk_threw(e);
}

int32_t mlk_secret_wrap(const char *slot, int64_t slot_len, const uint8_t *key, uint8_t *out, int64_t out_cap, int64_t *out_len) {
  if (!mlk_slot_ok(slot, slot_len) || !key || !out || !out_len || out_cap < MLK_IV_LEN + MLK_SEALED_LEN) return MLK_KS_ERR_BAD_ARG;
  *out_len = 0;
  mlk_scope s;
  int32_t rc = MLK_KS_ERR_UNAVAILABLE;
  if (mlk_enter(&s)) {
    JNIEnv *e = s.env;
    jstring alias = mlk_alias(e, slot, slot_len);
    jobject by = mlk_open_store(e) ? mlk_make_key(e, alias) : NULL;
    jobject cipher = by ? mlk_cipher(e) : NULL;
    jvalue a[2] = {{.i = MLK_ENCRYPT}, {.l = by}};
    if (mlk_run(e, cipher, "javax/crypto/Cipher", "init", "(ILjava/security/Key;)V", a)) {
      jbyteArray iv = (jbyteArray)mlk_call(e, cipher, "javax/crypto/Cipher", "getIV", "()[B", NULL);
      jbyteArray sealed = iv ? mlk_do_final(e, cipher, key, MLK_SECRET_KEY_LEN) : NULL;
      if (mlk_take(e, iv, out, MLK_IV_LEN) && mlk_take(e, sealed, out + MLK_IV_LEN, MLK_SEALED_LEN)) {
        *out_len = MLK_IV_LEN + MLK_SEALED_LEN;
        rc = MLK_KS_OK;
      }
    }
  }
  mlk_leave(&s);
  return rc;
}

int32_t mlk_secret_unwrap(const char *slot, int64_t slot_len, const uint8_t *blob, int64_t blob_len, uint8_t *out_key) {
  if (!mlk_slot_ok(slot, slot_len) || !out_key) return MLK_KS_ERR_BAD_ARG;
  if (!blob || blob_len != MLK_IV_LEN + MLK_SEALED_LEN) return MLK_KS_ERR_AUTH_FAILED;
  mlk_scope s;
  int32_t rc = MLK_KS_ERR_UNAVAILABLE;
  if (mlk_enter(&s)) {
    JNIEnv *e = s.env;
    jobject ks = mlk_open_store(e);
    jvalue named[2] = {{.l = mlk_alias(e, slot, slot_len)}, {.l = NULL}};
    jobject by = mlk_call(e, ks, "java/security/KeyStore", "getKey", "(Ljava/lang/String;[C)Ljava/security/Key;", named);
    if (ks && !by && !mlk_threw(e)) {
      rc = MLK_KS_ERR_NOT_FOUND;
    } else if (by) {
      jobject cipher = mlk_cipher(e);
      jbyteArray iv = mlk_bytes(e, blob, MLK_IV_LEN);
      if (cipher && iv) {
        jvalue sp[2] = {{.i = 128}, {.l = iv}};
        jvalue a[3] = {{.i = MLK_DECRYPT}, {.l = by}, {.l = mlk_new(e, "javax/crypto/spec/GCMParameterSpec", "(I[B)V", sp)}};
        if (a[2].l && mlk_run(e, cipher, "javax/crypto/Cipher", "init", "(ILjava/security/Key;Ljava/security/spec/AlgorithmParameterSpec;)V", a)) {
          jbyteArray plain = mlk_do_final(e, cipher, blob + MLK_IV_LEN, MLK_SEALED_LEN);
          jthrowable why = (*e)->ExceptionOccurred(e);
          if (why) {
            (*e)->ExceptionClear(e);
            jclass tag = (*e)->FindClass(e, "javax/crypto/AEADBadTagException");
            if (tag && (*e)->IsInstanceOf(e, why, tag)) rc = MLK_KS_ERR_AUTH_FAILED;
          } else if (mlk_take(e, plain, out_key, MLK_SECRET_KEY_LEN)) {
            rc = MLK_KS_OK;
          }
        }
      }
    }
  }
  mlk_leave(&s);
  return rc;
}

int32_t mlk_secret_forget(const char *slot, int64_t slot_len) {
  if (!mlk_slot_ok(slot, slot_len)) return MLK_KS_ERR_BAD_ARG;
  mlk_scope s;
  int32_t rc = MLK_KS_ERR_UNAVAILABLE;
  if (mlk_enter(&s)) {
    jobject ks = mlk_open_store(s.env);
    jvalue a[1] = {{.l = mlk_alias(s.env, slot, slot_len)}};
    if (mlk_run(s.env, ks, "java/security/KeyStore", "deleteEntry", "(Ljava/lang/String;)V", a)) rc = MLK_KS_OK;
  }
  mlk_leave(&s);
  return rc;
}

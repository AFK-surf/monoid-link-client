// Linux: Secret Service (GNOME Keyring / KWallet) via runtime `dlopen("libsecret-1.so.0")`.
//
// Design constraints:
// - Zero link-time `-lsecret-1` / `-ldbus-1` dependency and zero `libsecret-1-dev` header requirement.
// - Production code only ever `dlopen`s `"libsecret-1.so.0"` (never reads an env var for library path).
// - Never prompts to create or unlock a keyring: locked default collection returns MLK_KS_ERR_UNAVAILABLE.
// - Missing library, missing D-Bus session bus, missing `org.freedesktop.secrets`, or NULL default
//   collection cleanly fall back to a raw 32-byte key in the caller's `0600` file for *new* keys.
// - Once a key file carries the 4-byte `"ss1\0"` marker, missing/locked Secret Service always returns
//   MLK_KS_ERR_UNAVAILABLE and never falls back to plaintext or creates a replacement key.
#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif
#include <dlfcn.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include "secret_store.h"

#define MLK_SS_TAG_LEN 4
static const uint8_t MLK_SS_TAG[MLK_SS_TAG_LEN] = { 's', 's', '1', '\0' };

#define MLK_SECRET_SERVICE_OPEN_SESSION 2 /* SECRET_SERVICE_OPEN_SESSION */
#define MLK_SECRET_COLLECTION_NONE 0      /* SECRET_COLLECTION_NONE */
#define MLK_SECRET_SCHEMA_NONE 0          /* SECRET_SCHEMA_NONE */
#define MLK_SECRET_SCHEMA_ATTR_STRING 0   /* SECRET_SCHEMA_ATTRIBUTE_STRING */

typedef struct {
  uint32_t domain;
  int32_t code;
  char *message;
} MlkGError;

typedef struct {
  const char *name;
  int32_t type;
} MlkSecretSchemaAttribute;

typedef struct {
  const char *name;
  int32_t flags;
  MlkSecretSchemaAttribute attributes[32];
  int32_t reserved;
  void *reserved1;
  void *reserved2;
  void *reserved3;
  void *reserved4;
  void *reserved5;
  void *reserved6;
  void *reserved7;
} MlkSecretSchema;

static const MlkSecretSchema MLK_SCHEMA = {
  "build.monoid.link.LocalKey",
  MLK_SECRET_SCHEMA_NONE,
  {
    { "application", MLK_SECRET_SCHEMA_ATTR_STRING },
    { "slot", MLK_SECRET_SCHEMA_ATTR_STRING },
    { NULL, 0 },
  },
  0,
  NULL, NULL, NULL, NULL, NULL, NULL, NULL,
};

typedef void *(*fn_secret_service_get_sync)(int32_t flags, void *cancellable, MlkGError **error);
typedef void *(*fn_secret_collection_for_alias_sync)(
    void *service, const char *alias, int32_t flags, void *cancellable, MlkGError **error);
typedef int32_t (*fn_secret_collection_get_locked)(void *self);
typedef int32_t (*fn_secret_password_storev_sync)(
    const MlkSecretSchema *schema,
    void *attributes,
    const char *collection,
    const char *label,
    const char *password,
    void *cancellable,
    MlkGError **error);
typedef char *(*fn_secret_password_lookupv_sync)(
    const MlkSecretSchema *schema, void *attributes, void *cancellable, MlkGError **error);
typedef int32_t (*fn_secret_password_clearv_sync)(
    const MlkSecretSchema *schema, void *attributes, void *cancellable, MlkGError **error);
typedef void (*fn_secret_password_free)(char *password);

typedef void (*fn_g_error_free)(MlkGError *error);
typedef void (*fn_g_object_unref)(void *object);
typedef void *(*fn_g_hash_table_new)(void *hash_func, void *key_equal_func);
typedef void (*fn_g_hash_table_insert)(void *hash_table, void *key, void *value);
typedef void (*fn_g_hash_table_unref)(void *hash_table);

typedef struct {
  int loaded;
  int ok;
  int is_test_lib;
  void *lib_secret;
  void *lib_glib;
  void *lib_gobj;
  fn_secret_service_get_sync service_get_sync;
  fn_secret_collection_for_alias_sync collection_for_alias_sync;
  fn_secret_collection_get_locked collection_get_locked;
  fn_secret_password_storev_sync password_storev_sync;
  fn_secret_password_lookupv_sync password_lookupv_sync;
  fn_secret_password_clearv_sync password_clearv_sync;
  fn_secret_password_free password_free;
  fn_g_error_free error_free;
  fn_g_object_unref object_unref;
  fn_g_hash_table_new hash_table_new;
  void *str_hash;
  void *str_equal;
  fn_g_hash_table_insert hash_table_insert;
  fn_g_hash_table_unref hash_table_unref;
} MlkSsApi;

static pthread_mutex_t g_ss_mu = PTHREAD_MUTEX_INITIALIZER;
static MlkSsApi g_ss_api;
#ifdef MLK_SECRET_LINUX_TEST_HOOK
static char g_test_lib_path[512];
static int g_test_lib_override = 0;

int32_t mlk_secret_linux_set_lib_path_for_test(const char *path, int64_t path_len) {
  pthread_mutex_lock(&g_ss_mu);
  if (g_ss_api.is_test_lib && g_ss_api.lib_secret) {
    dlclose(g_ss_api.lib_secret);
  }
  memset(&g_ss_api, 0, sizeof(g_ss_api));
  if (!path || path_len < 0) {
    g_test_lib_override = 0;
    g_test_lib_path[0] = '\0';
  } else if (path_len >= (int64_t)sizeof(g_test_lib_path)) {
    pthread_mutex_unlock(&g_ss_mu);
    return MLK_KS_ERR_BAD_ARG;
  } else {
    memcpy(g_test_lib_path, path, (size_t)path_len);
    g_test_lib_path[path_len] = '\0';
    g_test_lib_override = 1;
  }
  pthread_mutex_unlock(&g_ss_mu);
  return MLK_KS_OK;
}
#endif

static void *resolve_sym(void *primary, void *fallback1, void *fallback2, const char *name) {
  void *p = primary ? dlsym(primary, name) : NULL;
  if (!p && fallback1) p = dlsym(fallback1, name);
  if (!p && fallback2) p = dlsym(fallback2, name);
  return p;
}

static int load_ss_api_locked(void) {
  if (g_ss_api.loaded) return g_ss_api.ok;
  g_ss_api.loaded = 1;
#ifdef MLK_SECRET_LINUX_TEST_HOOK
  const int use_test_lib = g_test_lib_override;
  const char *lib_name = use_test_lib ? g_test_lib_path : "libsecret-1.so.0";
#else
  const int use_test_lib = 0;
  const char *lib_name = "libsecret-1.so.0";
#endif
  if (!lib_name[0]) return 0;

  void *hs = dlopen(lib_name, RTLD_LAZY | RTLD_LOCAL);
  if (!hs) return 0;
  g_ss_api.lib_secret = hs;
  g_ss_api.is_test_lib = use_test_lib;

  void *hg = NULL;
  void *ho = NULL;
  if (!use_test_lib) {
    hg = dlopen("libglib-2.0.so.0", RTLD_LAZY | RTLD_LOCAL);
    ho = dlopen("libgobject-2.0.so.0", RTLD_LAZY | RTLD_LOCAL);
    g_ss_api.lib_glib = hg;
    g_ss_api.lib_gobj = ho;
  }

  g_ss_api.service_get_sync = (fn_secret_service_get_sync)dlsym(hs, "secret_service_get_sync");
  g_ss_api.collection_for_alias_sync =
      (fn_secret_collection_for_alias_sync)dlsym(hs, "secret_collection_for_alias_sync");
  g_ss_api.collection_get_locked =
      (fn_secret_collection_get_locked)dlsym(hs, "secret_collection_get_locked");
  g_ss_api.password_storev_sync =
      (fn_secret_password_storev_sync)dlsym(hs, "secret_password_storev_sync");
  g_ss_api.password_lookupv_sync =
      (fn_secret_password_lookupv_sync)dlsym(hs, "secret_password_lookupv_sync");
  g_ss_api.password_clearv_sync =
      (fn_secret_password_clearv_sync)dlsym(hs, "secret_password_clearv_sync");
  g_ss_api.password_free = (fn_secret_password_free)dlsym(hs, "secret_password_free");

  g_ss_api.error_free = (fn_g_error_free)resolve_sym(hs, hg, ho, "g_error_free");
  g_ss_api.object_unref = (fn_g_object_unref)resolve_sym(hs, ho, hg, "g_object_unref");
  g_ss_api.hash_table_new = (fn_g_hash_table_new)resolve_sym(hs, hg, ho, "g_hash_table_new");
  g_ss_api.str_hash = resolve_sym(hs, hg, ho, "g_str_hash");
  g_ss_api.str_equal = resolve_sym(hs, hg, ho, "g_str_equal");
  g_ss_api.hash_table_insert = (fn_g_hash_table_insert)resolve_sym(hs, hg, ho, "g_hash_table_insert");
  g_ss_api.hash_table_unref = (fn_g_hash_table_unref)resolve_sym(hs, hg, ho, "g_hash_table_unref");

  if (g_ss_api.service_get_sync &&
      g_ss_api.collection_for_alias_sync &&
      g_ss_api.collection_get_locked &&
      g_ss_api.password_storev_sync &&
      g_ss_api.password_lookupv_sync &&
      g_ss_api.password_clearv_sync &&
      g_ss_api.password_free &&
      g_ss_api.error_free &&
      g_ss_api.object_unref &&
      g_ss_api.hash_table_new &&
      g_ss_api.str_hash &&
      g_ss_api.str_equal &&
      g_ss_api.hash_table_insert &&
      g_ss_api.hash_table_unref) {
    g_ss_api.ok = 1;
  }
  return g_ss_api.ok;
}

static int has_dbus_session(void) {
#ifdef MLK_SECRET_LINUX_TEST_HOOK
  if (g_test_lib_override) return 1;
#endif
  const char *addr = getenv("DBUS_SESSION_BUS_ADDRESS");
  if (addr && addr[0]) return 1;
  const char *rt = getenv("XDG_RUNTIME_DIR");
  if (rt && rt[0]) {
    char bus_path[512];
    int n = snprintf(bus_path, sizeof(bus_path), "%s/bus", rt);
    if (n > 0 && n < (int)sizeof(bus_path) && access(bus_path, F_OK) == 0) return 1;
  }
  return 0;
}

static int err_means_no_service(const MlkGError *err) {
  if (!err || !err->message) return 0;
  const char *m = err->message;
  return strstr(m, "ServiceUnknown") != NULL ||
         strstr(m, "NameHasNoOwner") != NULL ||
         strstr(m, "not provided by any .service") != NULL ||
         strstr(m, "No such interface") != NULL ||
         strstr(m, "Cannot autolaunch") != NULL ||
         strstr(m, "Failed to execute child process") != NULL;
}

typedef enum {
  MLK_SS_READY = 0,
  MLK_SS_NO_STORE = 1,
  MLK_SS_UNAVAILABLE = 2,
} MlkSsState;

static MlkSsState probe_default_unlocked_locked(void) {
  if (!load_ss_api_locked()) return MLK_SS_NO_STORE;
  if (!has_dbus_session()) return MLK_SS_NO_STORE;

  MlkGError *err = NULL;
  void *svc = g_ss_api.service_get_sync(MLK_SECRET_SERVICE_OPEN_SESSION, NULL, &err);
  if (!svc) {
    int no_svc = err_means_no_service(err);
    if (err) g_ss_api.error_free(err);
    return no_svc ? MLK_SS_NO_STORE : MLK_SS_UNAVAILABLE;
  }
  if (err) {
    g_ss_api.error_free(err);
    err = NULL;
  }

  void *col = g_ss_api.collection_for_alias_sync(svc, "default", MLK_SECRET_COLLECTION_NONE, NULL, &err);
  if (!col) {
    int no_svc = err ? err_means_no_service(err) : 1;
    if (err) g_ss_api.error_free(err);
    g_ss_api.object_unref(svc);
    return no_svc ? MLK_SS_NO_STORE : MLK_SS_UNAVAILABLE;
  }
  if (err) g_ss_api.error_free(err);

  int32_t locked = g_ss_api.collection_get_locked(col);
  g_ss_api.object_unref(col);
  g_ss_api.object_unref(svc);
  return locked ? MLK_SS_UNAVAILABLE : MLK_SS_READY;
}

static void *make_attrs_locked(const char *slot_z) {
  void *ht = g_ss_api.hash_table_new(g_ss_api.str_hash, g_ss_api.str_equal);
  if (!ht) return NULL;
  g_ss_api.hash_table_insert(ht, (void *)"application", (void *)"monoid.link");
  g_ss_api.hash_table_insert(ht, (void *)"slot", (void *)slot_z);
  return ht;
}

static void bytes_to_hex(const uint8_t *in, size_t n, char *out) {
  static const char digits[] = "0123456789abcdef";
  for (size_t i = 0; i < n; i++) {
    out[i * 2] = digits[in[i] >> 4];
    out[i * 2 + 1] = digits[in[i] & 0x0f];
  }
  out[n * 2] = '\0';
}

static int hex_nibble(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}

static int hex_to_bytes_32(const char *hex, uint8_t out[MLK_SECRET_KEY_LEN]) {
  if (!hex || strlen(hex) != MLK_SECRET_KEY_LEN * 2) return 0;
  for (size_t i = 0; i < MLK_SECRET_KEY_LEN; i++) {
    int hi = hex_nibble(hex[i * 2]);
    int lo = hex_nibble(hex[i * 2 + 1]);
    if (hi < 0 || lo < 0) {
      mlk_wipe(out, MLK_SECRET_KEY_LEN);
      return 0;
    }
    out[i] = (uint8_t)((hi << 4) | lo);
  }
  return 1;
}

int32_t mlk_secret_wrap(
    const char *slot, int64_t slot_len, const uint8_t *key, uint8_t *out, int64_t out_cap, int64_t *out_len) {
  if (!mlk_slot_ok(slot, slot_len) || !key || !out || !out_len || out_cap < MLK_SECRET_KEY_LEN) {
    return MLK_KS_ERR_BAD_ARG;
  }
  char slot_z[65];
  memcpy(slot_z, slot, (size_t)slot_len);
  slot_z[slot_len] = '\0';

  pthread_mutex_lock(&g_ss_mu);
  MlkSsState st = probe_default_unlocked_locked();
  if (st == MLK_SS_NO_STORE) {
    pthread_mutex_unlock(&g_ss_mu);
    memcpy(out, key, MLK_SECRET_KEY_LEN);
    *out_len = MLK_SECRET_KEY_LEN;
    return MLK_KS_OK;
  }
  if (st != MLK_SS_READY) {
    pthread_mutex_unlock(&g_ss_mu);
    return MLK_KS_ERR_UNAVAILABLE;
  }
  void *attrs = make_attrs_locked(slot_z);
  if (!attrs) {
    pthread_mutex_unlock(&g_ss_mu);
    return MLK_KS_ERR_INTERNAL;
  }
  char hex[MLK_SECRET_KEY_LEN * 2 + 1];
  bytes_to_hex(key, MLK_SECRET_KEY_LEN, hex);
  char label[96];
  snprintf(label, sizeof(label), "monoid.link local key %s", slot_z);

  MlkGError *err = NULL;
  int32_t ok = g_ss_api.password_storev_sync(&MLK_SCHEMA, attrs, "default", label, hex, NULL, &err);
  mlk_wipe(hex, sizeof(hex));
  g_ss_api.hash_table_unref(attrs);
  if (err) g_ss_api.error_free(err);
  pthread_mutex_unlock(&g_ss_mu);

  if (!ok) return MLK_KS_ERR_UNAVAILABLE;
  memcpy(out, MLK_SS_TAG, MLK_SS_TAG_LEN);
  *out_len = MLK_SS_TAG_LEN;
  return MLK_KS_OK;
}

int32_t mlk_secret_unwrap(
    const char *slot, int64_t slot_len, const uint8_t *blob, int64_t blob_len, uint8_t *out_key) {
  if (!mlk_slot_ok(slot, slot_len) || !out_key) return MLK_KS_ERR_BAD_ARG;
  if (!blob) return MLK_KS_ERR_AUTH_FAILED;
  /* Legacy 0600 file key (32 raw bytes); sealed_files.pion migrates it when Secret Service is ready. */
  if (blob_len == MLK_SECRET_KEY_LEN) {
    memcpy(out_key, blob, MLK_SECRET_KEY_LEN);
    return MLK_KS_OK;
  }
  if (blob_len != MLK_SS_TAG_LEN || memcmp(blob, MLK_SS_TAG, MLK_SS_TAG_LEN) != 0) {
    return MLK_KS_ERR_AUTH_FAILED;
  }
  char slot_z[65];
  memcpy(slot_z, slot, (size_t)slot_len);
  slot_z[slot_len] = '\0';

  pthread_mutex_lock(&g_ss_mu);
  /* For `"ss1\0"` keys, missing library / no D-Bus / locked collection MUST fail closed as UNAVAILABLE. */
  if (probe_default_unlocked_locked() != MLK_SS_READY) {
    pthread_mutex_unlock(&g_ss_mu);
    return MLK_KS_ERR_UNAVAILABLE;
  }
  void *attrs = make_attrs_locked(slot_z);
  if (!attrs) {
    pthread_mutex_unlock(&g_ss_mu);
    return MLK_KS_ERR_INTERNAL;
  }
  MlkGError *err = NULL;
  char *pw = g_ss_api.password_lookupv_sync(&MLK_SCHEMA, attrs, NULL, &err);
  g_ss_api.hash_table_unref(attrs);
  if (err) {
    g_ss_api.error_free(err);
    if (pw) {
      mlk_wipe(pw, strlen(pw));
      g_ss_api.password_free(pw);
    }
    pthread_mutex_unlock(&g_ss_mu);
    return MLK_KS_ERR_UNAVAILABLE;
  }
  if (!pw) {
    pthread_mutex_unlock(&g_ss_mu);
    return MLK_KS_ERR_NOT_FOUND;
  }
  int valid = hex_to_bytes_32(pw, out_key);
  mlk_wipe(pw, strlen(pw));
  g_ss_api.password_free(pw);
  pthread_mutex_unlock(&g_ss_mu);
  return valid ? MLK_KS_OK : MLK_KS_ERR_AUTH_FAILED;
}

int32_t mlk_secret_forget(const char *slot, int64_t slot_len) {
  if (!mlk_slot_ok(slot, slot_len)) return MLK_KS_ERR_BAD_ARG;
  char slot_z[65];
  memcpy(slot_z, slot, (size_t)slot_len);
  slot_z[slot_len] = '\0';

  pthread_mutex_lock(&g_ss_mu);
  if (probe_default_unlocked_locked() == MLK_SS_READY) {
    void *attrs = make_attrs_locked(slot_z);
    if (attrs) {
      MlkGError *err = NULL;
      (void)g_ss_api.password_clearv_sync(&MLK_SCHEMA, attrs, NULL, &err);
      if (err) g_ss_api.error_free(err);
      g_ss_api.hash_table_unref(attrs);
    }
  }
  pthread_mutex_unlock(&g_ss_mu);
  return MLK_KS_OK;
}

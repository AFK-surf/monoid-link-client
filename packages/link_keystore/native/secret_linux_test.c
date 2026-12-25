/*
 * Standalone unit test for `secret_linux.c` (zero libsecret-1-dev or GNOME Keyring daemon required).
 *
 * Build & run:
 *   cc -shared -fPIC -O2 -DMOCK_LIBSECRET -o "$T/libsecret-mock.so.0" secret_linux_test.c
 *   cc -O2 -Wall -Wextra -Werror -DMLK_SECRET_LINUX_TEST_HOOK -Inative -o "$T/secret_linux_test" \
 *      secret_linux.c secret_linux_test.c -ldl -lpthread
 *   "$T/secret_linux_test" "$T/libsecret-mock.so.0"
 *   "$T/secret_linux_test" --probe-system
 */
#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef MOCK_LIBSECRET

typedef struct {
  uint32_t domain;
  int32_t code;
  char *message;
} MockGError;

typedef struct {
  const char *name;
  int32_t type;
} MockSchemaAttr;

typedef struct {
  const char *name;
  int32_t flags;
  MockSchemaAttr attributes[32];
  int32_t reserved;
  void *reserved1;
  void *reserved2;
  void *reserved3;
  void *reserved4;
  void *reserved5;
  void *reserved6;
  void *reserved7;
} MockSchema;

typedef struct {
  char key[64];
  char val[128];
} MockKV;

typedef struct {
  int count;
  MockKV items[8];
} MockMap;

typedef struct {
  int used;
  char app[64];
  char slot[128];
  char pw[128];
} MockEntry;

/* Modes: 0=ok, 1=locked, 2=no_service, 3=null_default_collection, 4=store_fails, 5=lookup_error */
static int g_mode = 0;
static int g_corrupt_lookup = 0;
static int g_last_service_flags = -1;
static int g_last_collection_flags = -1;
static char g_last_collection_alias[64];
static char g_last_store_collection[64];
static char g_last_schema_name[128];
static int g_last_schema_flags = -1;
static int g_store_calls = 0;
static int g_clear_calls = 0;
static int g_svc_token = 1;
static int g_col_token = 2;
static MockEntry g_entries[32];

static MockGError *make_err(const char *msg) {
  MockGError *e = (MockGError *)calloc(1, sizeof(*e));
  e->domain = 1;
  e->code = 2;
  e->message = strdup(msg);
  return e;
}

static const char *map_get(MockMap *m, const char *k) {
  if (!m) return NULL;
  for (int i = 0; i < m->count; i++) {
    if (strcmp(m->items[i].key, k) == 0) return m->items[i].val;
  }
  return NULL;
}

void mock_reset(int mode) {
  g_mode = mode;
  g_corrupt_lookup = 0;
  g_last_service_flags = -1;
  g_last_collection_flags = -1;
  g_last_collection_alias[0] = '\0';
  g_last_store_collection[0] = '\0';
  g_last_schema_name[0] = '\0';
  g_last_schema_flags = -1;
  g_store_calls = 0;
  g_clear_calls = 0;
  if (mode == 0) {
    memset(g_entries, 0, sizeof(g_entries));
  }
}

void mock_set_mode(int mode) { g_mode = mode; }
void mock_set_corrupt_lookup(int v) { g_corrupt_lookup = v; }
int mock_last_service_flags(void) { return g_last_service_flags; }
int mock_last_collection_flags(void) { return g_last_collection_flags; }
const char *mock_last_collection_alias(void) { return g_last_collection_alias; }
const char *mock_last_store_collection(void) { return g_last_store_collection; }
const char *mock_last_schema_name(void) { return g_last_schema_name; }
int mock_last_schema_flags(void) { return g_last_schema_flags; }
int mock_store_calls(void) { return g_store_calls; }
int mock_clear_calls(void) { return g_clear_calls; }
int mock_item_count(void) {
  int n = 0;
  for (int i = 0; i < 32; i++) if (g_entries[i].used) n++;
  return n;
}
const char *mock_stored_pw(const char *slot) {
  for (int i = 0; i < 32; i++) {
    if (g_entries[i].used && strcmp(g_entries[i].slot, slot) == 0) return g_entries[i].pw;
  }
  return NULL;
}

void *secret_service_get_sync(int32_t flags, void *cancellable, MockGError **error) {
  (void)cancellable;
  g_last_service_flags = flags;
  if (g_mode == 2) {
    if (error) *error = make_err("The name org.freedesktop.secrets was not provided by any .service files");
    return NULL;
  }
  return &g_svc_token;
}

void *secret_collection_for_alias_sync(
    void *service, const char *alias, int32_t flags, void *cancellable, MockGError **error) {
  (void)service;
  (void)cancellable;
  (void)error;
  g_last_collection_flags = flags;
  snprintf(g_last_collection_alias, sizeof(g_last_collection_alias), "%s", alias ? alias : "");
  if (g_mode == 3) return NULL;
  return &g_col_token;
}

int32_t secret_collection_get_locked(void *self) {
  (void)self;
  return g_mode == 1 ? 1 : 0;
}

int32_t secret_password_storev_sync(
    const MockSchema *schema,
    void *attributes,
    const char *collection,
    const char *label,
    const char *password,
    void *cancellable,
    MockGError **error) {
  (void)label;
  (void)cancellable;
  g_store_calls++;
  if (schema && schema->name) {
    snprintf(g_last_schema_name, sizeof(g_last_schema_name), "%s", schema->name);
    g_last_schema_flags = schema->flags;
  }
  snprintf(g_last_store_collection, sizeof(g_last_store_collection), "%s", collection ? collection : "");
  if (g_mode == 4) {
    if (error) *error = make_err("store rejected");
    return 0;
  }
  MockMap *m = (MockMap *)attributes;
  const char *app = map_get(m, "application");
  const char *slot = map_get(m, "slot");
  if (!app || !slot || !password) return 0;
  for (int i = 0; i < 32; i++) {
    if (g_entries[i].used && strcmp(g_entries[i].app, app) == 0 && strcmp(g_entries[i].slot, slot) == 0) {
      snprintf(g_entries[i].pw, sizeof(g_entries[i].pw), "%s", password);
      return 1;
    }
  }
  for (int i = 0; i < 32; i++) {
    if (!g_entries[i].used) {
      g_entries[i].used = 1;
      snprintf(g_entries[i].app, sizeof(g_entries[i].app), "%s", app);
      snprintf(g_entries[i].slot, sizeof(g_entries[i].slot), "%s", slot);
      snprintf(g_entries[i].pw, sizeof(g_entries[i].pw), "%s", password);
      return 1;
    }
  }
  return 0;
}

char *secret_password_lookupv_sync(
    const MockSchema *schema, void *attributes, void *cancellable, MockGError **error) {
  (void)schema;
  (void)cancellable;
  if (g_mode == 5) {
    if (error) *error = make_err("lookup failed");
    return NULL;
  }
  if (g_corrupt_lookup == 1) return strdup("deadbeef");
  if (g_corrupt_lookup == 2) {
    char *s = (char *)malloc(65);
    memset(s, 'A', 64); /* uppercase rejected by strict lowercase hex decoder */
    s[64] = '\0';
    return s;
  }
  MockMap *m = (MockMap *)attributes;
  const char *app = map_get(m, "application");
  const char *slot = map_get(m, "slot");
  if (!app || !slot) return NULL;
  for (int i = 0; i < 32; i++) {
    if (g_entries[i].used && strcmp(g_entries[i].app, app) == 0 && strcmp(g_entries[i].slot, slot) == 0) {
      return strdup(g_entries[i].pw);
    }
  }
  return NULL;
}

int32_t secret_password_clearv_sync(
    const MockSchema *schema, void *attributes, void *cancellable, MockGError **error) {
  (void)schema;
  (void)cancellable;
  (void)error;
  g_clear_calls++;
  MockMap *m = (MockMap *)attributes;
  const char *app = map_get(m, "application");
  const char *slot = map_get(m, "slot");
  if (!app || !slot) return 0;
  for (int i = 0; i < 32; i++) {
    if (g_entries[i].used && strcmp(g_entries[i].app, app) == 0 && strcmp(g_entries[i].slot, slot) == 0) {
      memset(&g_entries[i], 0, sizeof(g_entries[i]));
      return 1;
    }
  }
  return 0;
}

void secret_password_free(char *password) { free(password); }
void g_error_free(MockGError *error) {
  if (!error) return;
  free(error->message);
  free(error);
}
void g_object_unref(void *object) { (void)object; }
void *g_hash_table_new(void *h, void *eq) {
  (void)h;
  (void)eq;
  return calloc(1, sizeof(MockMap));
}
uint32_t g_str_hash(const void *p) { return (uint32_t)(uintptr_t)p; }
int32_t g_str_equal(const void *a, const void *b) { return strcmp((const char *)a, (const char *)b) == 0; }
void g_hash_table_insert(void *ht, void *k, void *v) {
  MockMap *m = (MockMap *)ht;
  if (!m || m->count >= 8) return;
  snprintf(m->items[m->count].key, sizeof(m->items[m->count].key), "%s", (const char *)k);
  snprintf(m->items[m->count].val, sizeof(m->items[m->count].val), "%s", (const char *)v);
  m->count++;
}
void g_hash_table_unref(void *ht) { free(ht); }

#else /* test driver */

#include <dlfcn.h>
#include <sys/wait.h>
#include <unistd.h>
#include "secret_store.h"

extern int32_t mlk_secret_linux_set_lib_path_for_test(const char *path, int64_t path_len);

static int failures = 0;
#define CHECK(cond, msg)                                                              \
  do {                                                                                \
    if (!(cond)) {                                                                    \
      fprintf(stderr, "FAIL line %d: %s\n", __LINE__, (msg));                         \
      failures++;                                                                     \
    }                                                                                 \
  } while (0)

static void fill_key(uint8_t k[32], uint8_t seed) {
  for (int i = 0; i < 32; i++) k[i] = (uint8_t)(seed ^ (uint8_t)(i * 7 + 3));
}

static void probe_system_libsecret(void) {
  void *hs = dlopen("libsecret-1.so.0", RTLD_LAZY | RTLD_LOCAL);
  if (!hs) {
    printf("system libsecret-1.so.0 absent; symbol probe skipped\n");
    return;
  }
  void *hg = dlopen("libglib-2.0.so.0", RTLD_LAZY | RTLD_LOCAL);
  void *ho = dlopen("libgobject-2.0.so.0", RTLD_LAZY | RTLD_LOCAL);
  const char *secret_syms[] = {
      "secret_service_get_sync",
      "secret_collection_for_alias_sync",
      "secret_collection_get_locked",
      "secret_password_storev_sync",
      "secret_password_lookupv_sync",
      "secret_password_clearv_sync",
      "secret_password_free",
  };
  for (size_t i = 0; i < sizeof(secret_syms) / sizeof(secret_syms[0]); i++) {
    CHECK(dlsym(hs, secret_syms[i]) != NULL, secret_syms[i]);
  }
  const char *glib_syms[] = {
      "g_error_free",
      "g_object_unref",
      "g_hash_table_new",
      "g_str_hash",
      "g_str_equal",
      "g_hash_table_insert",
      "g_hash_table_unref",
  };
  for (size_t i = 0; i < sizeof(glib_syms) / sizeof(glib_syms[0]); i++) {
    void *p = dlsym(hs, glib_syms[i]);
    if (!p && hg) p = dlsym(hg, glib_syms[i]);
    if (!p && ho) p = dlsym(ho, glib_syms[i]);
    CHECK(p != NULL, glib_syms[i]);
  }
  printf("system libsecret-1.so.0 probe: %s\n", failures == 0 ? "all 14 symbols resolved" : "FAILED");
}

int main(int argc, char **argv) {
  if (argc == 2 && strcmp(argv[1], "--probe-system") == 0) {
    probe_system_libsecret();
    return failures == 0 ? 0 : 1;
  }
  if (argc != 2) {
    fprintf(stderr, "usage: %s <mock-libsecret.so | --probe-system>\n", argv[0]);
    return 2;
  }
  const char *mock_path = argv[1];
  void *mh = dlopen(mock_path, RTLD_LAZY | RTLD_GLOBAL);
  CHECK(mh != NULL, "dlopen mock control handle");
  if (!mh) return 1;

  void (*mock_reset)(int) = (void (*)(int))dlsym(mh, "mock_reset");
  void (*mock_set_mode)(int) = (void (*)(int))dlsym(mh, "mock_set_mode");
  void (*mock_set_corrupt_lookup)(int) = (void (*)(int))dlsym(mh, "mock_set_corrupt_lookup");
  int (*mock_last_service_flags)(void) = (int (*)(void))dlsym(mh, "mock_last_service_flags");
  int (*mock_last_collection_flags)(void) = (int (*)(void))dlsym(mh, "mock_last_collection_flags");
  const char *(*mock_last_collection_alias)(void) = (const char *(*)(void))dlsym(mh, "mock_last_collection_alias");
  const char *(*mock_last_store_collection)(void) = (const char *(*)(void))dlsym(mh, "mock_last_store_collection");
  const char *(*mock_last_schema_name)(void) = (const char *(*)(void))dlsym(mh, "mock_last_schema_name");
  int (*mock_last_schema_flags)(void) = (int (*)(void))dlsym(mh, "mock_last_schema_flags");
  int (*mock_item_count)(void) = (int (*)(void))dlsym(mh, "mock_item_count");
  const char *(*mock_stored_pw)(const char *) = (const char *(*)(const char *))dlsym(mh, "mock_stored_pw");

  const uint8_t tag[4] = {'s', 's', '1', '\0'};
  const char *slot_a = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  const char *slot_b = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
  uint8_t key_a[32], key_b[32], out_key[32], blob[MLK_SECRET_BLOB_CAP];
  int64_t blob_len = 0;
  fill_key(key_a, 0x5a);
  fill_key(key_b, 0xa5);

  CHECK(mlk_secret_linux_set_lib_path_for_test(mock_path, (int64_t)strlen(mock_path)) == MLK_KS_OK, "set mock path");

  /* Mode 1: ok (store, hex encoding, zero-dialog flags, lookup, slot isolation, forget). */
  mock_reset(0);
  CHECK(mlk_secret_wrap(slot_a, 64, key_a, blob, sizeof(blob), &blob_len) == MLK_KS_OK, "wrap A ok");
  CHECK(blob_len == 4 && memcmp(blob, tag, 4) == 0, "wrap A emits ss1\\0 marker");
  CHECK(mock_last_service_flags() == 2, "OPEN_SESSION flag only");
  CHECK(mock_last_collection_flags() == 0, "COLLECTION_NONE flag (no unlock)");
  CHECK(strcmp(mock_last_collection_alias(), "default") == 0, "default collection alias");
  CHECK(strcmp(mock_last_store_collection(), "default") == 0, "store into default collection");
  CHECK(strcmp(mock_last_schema_name(), "build.monoid.link.LocalKey") == 0, "schema name");
  CHECK(mock_last_schema_flags() == 0, "schema flags NONE");
  const char *pw_a = mock_stored_pw(slot_a);
  CHECK(pw_a != NULL && strlen(pw_a) == 64, "stored as 64-char hex");

  CHECK(mlk_secret_wrap(slot_b, 64, key_b, blob, sizeof(blob), &blob_len) == MLK_KS_OK, "wrap B ok");
  CHECK(mock_item_count() == 2, "slot isolation keeps 2 entries");

  memset(out_key, 0, sizeof(out_key));
  CHECK(mlk_secret_unwrap(slot_a, 64, tag, 4, out_key) == MLK_KS_OK && memcmp(out_key, key_a, 32) == 0, "unwrap A matches");
  CHECK(mlk_secret_unwrap(slot_b, 64, tag, 4, out_key) == MLK_KS_OK && memcmp(out_key, key_b, 32) == 0, "unwrap B matches");
  CHECK(mlk_secret_unwrap("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 64, tag, 4, out_key) == MLK_KS_ERR_NOT_FOUND, "missing slot returns NOT_FOUND");

  CHECK(mlk_secret_forget(slot_a, 64) == MLK_KS_OK, "forget A ok");
  CHECK(mock_item_count() == 1, "forget A leaves B intact");
  CHECK(mlk_secret_forget(slot_a, 64) == MLK_KS_OK, "forget absent slot ok");
  CHECK(mlk_secret_unwrap(slot_b, 64, tag, 4, out_key) == MLK_KS_OK && memcmp(out_key, key_b, 32) == 0, "B still intact");

  /* Mode 2: corrupt read-back (short hex & uppercase hex). */
  mock_set_corrupt_lookup(1);
  CHECK(mlk_secret_unwrap(slot_b, 64, tag, 4, out_key) == MLK_KS_ERR_AUTH_FAILED, "short hex rejected");
  mock_set_corrupt_lookup(2);
  CHECK(mlk_secret_unwrap(slot_b, 64, tag, 4, out_key) == MLK_KS_ERR_AUTH_FAILED, "uppercase hex rejected");
  mock_set_corrupt_lookup(0);

  /* Mode 3: locked collection (never falls back, never NOT_FOUND; legacy 32B still readable). */
  mock_set_mode(1);
  CHECK(mlk_secret_wrap(slot_a, 64, key_a, blob, sizeof(blob), &blob_len) == MLK_KS_ERR_UNAVAILABLE, "locked wrap UNAVAILABLE");
  CHECK(mlk_secret_unwrap(slot_b, 64, tag, 4, out_key) == MLK_KS_ERR_UNAVAILABLE, "locked ss1 unwrap UNAVAILABLE");
  CHECK(mlk_secret_unwrap(slot_a, 64, key_a, 32, out_key) == MLK_KS_OK && memcmp(out_key, key_a, 32) == 0, "legacy 32B still readable while locked");

  /* Mode 4: store failure while unlocked & lookup error fail closed as UNAVAILABLE. */
  mock_set_mode(4);
  CHECK(mlk_secret_wrap(slot_a, 64, key_a, blob, sizeof(blob), &blob_len) == MLK_KS_ERR_UNAVAILABLE, "store failure UNAVAILABLE");
  mock_set_mode(5);
  CHECK(mlk_secret_unwrap(slot_b, 64, tag, 4, out_key) == MLK_KS_ERR_UNAVAILABLE, "lookup error UNAVAILABLE");

  /* Mode 5: no org.freedesktop.secrets / null default collection (new key -> 32B fallback; ss1 -> UNAVAILABLE). */
  for (int m = 2; m <= 3; m++) {
    mock_set_mode(m);
    CHECK(mlk_secret_wrap(slot_a, 64, key_a, blob, sizeof(blob), &blob_len) == MLK_KS_OK, "no service wrap falls back");
    CHECK(blob_len == 32 && memcmp(blob, key_a, 32) == 0, "no service returns raw 32B");
    CHECK(mlk_secret_unwrap(slot_b, 64, tag, 4, out_key) == MLK_KS_ERR_UNAVAILABLE, "no service ss1 unwrap fails closed");
  }

  /* Mode 6: missing library (new key -> 32B fallback; ss1 -> UNAVAILABLE). */
  const char *missing = "/nonexistent/mlk-missing-libsecret-1.so.0";
  CHECK(mlk_secret_linux_set_lib_path_for_test(missing, (int64_t)strlen(missing)) == MLK_KS_OK, "set missing path");
  CHECK(mlk_secret_wrap(slot_a, 64, key_a, blob, sizeof(blob), &blob_len) == MLK_KS_OK, "missing lib wrap falls back");
  CHECK(blob_len == 32 && memcmp(blob, key_a, 32) == 0, "missing lib returns raw 32B");
  CHECK(mlk_secret_unwrap(slot_b, 64, tag, 4, out_key) == MLK_KS_ERR_UNAVAILABLE, "missing lib ss1 unwrap fails closed");

  /* Mode 7: no D-Bus session (fork child with unset DBUS_SESSION_BUS_ADDRESS & XDG_RUNTIME_DIR). */
  pid_t pid = fork();
  CHECK(pid >= 0, "fork for no-bus check");
  if (pid == 0) {
    unsetenv("DBUS_SESSION_BUS_ADDRESS");
    unsetenv("XDG_RUNTIME_DIR");
    mlk_secret_linux_set_lib_path_for_test(NULL, -1);
    uint8_t b2[MLK_SECRET_BLOB_CAP], k2[32];
    int64_t n2 = 0;
    int rc_w = mlk_secret_wrap(slot_a, 64, key_a, b2, sizeof(b2), &n2);
    int rc_u = mlk_secret_unwrap(slot_b, 64, tag, 4, k2);
    _exit((rc_w == MLK_KS_OK && n2 == 32 && memcmp(b2, key_a, 32) == 0 && rc_u == MLK_KS_ERR_UNAVAILABLE) ? 0 : 1);
  }
  if (pid > 0) {
    int status = 0;
    waitpid(pid, &status, 0);
    CHECK(WIFEXITED(status) && WEXITSTATUS(status) == 0, "no-bus child falls back for new key and fails closed for ss1");
  }

  /* Invalid blobs rejected. */
  CHECK(mlk_secret_unwrap(slot_a, 64, (const uint8_t *)"bad!", 4, out_key) == MLK_KS_ERR_AUTH_FAILED, "bad marker rejected");
  CHECK(mlk_secret_unwrap(slot_a, 64, tag, 3, out_key) == MLK_KS_ERR_AUTH_FAILED, "short marker rejected");
  CHECK(mlk_secret_wrap("UPPER", 5, key_a, blob, sizeof(blob), &blob_len) == MLK_KS_ERR_BAD_ARG, "non-hex slot rejected");

  mlk_secret_linux_set_lib_path_for_test(NULL, -1);
  printf("secret_linux_test: %d failure(s)\n", failures);
  return failures == 0 ? 0 : 1;
}

#endif

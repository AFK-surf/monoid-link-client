/*
 * A 32-byte key of this device, kept by the operating system.
 *
 * `slot` names the key (random hex, 1..64 characters of [0-9a-f]). `mlk_secret_wrap` hands the key to the system and
 * writes what the caller has to keep in a private file (`out`, up to MLK_SECRET_BLOB_CAP bytes); `mlk_secret_unwrap`
 * gives the key back for that. What it is differs:
 *   macOS, iOS: nothing; the key is a Keychain item, readable once the device was unlocked, never leaving it
 *   Android:    the key sealed by a Keystore key (AES-GCM)
 *   Windows:    the key sealed by DPAPI for this Windows user
 *   Linux:      4-byte `"ss1\0"` marker when kept by Secret Service via runtime `dlopen("libsecret-1.so.0")`,
 *               or the 32-byte key itself in a `0600` file when no keyring service is present (headless/container)
 *
 * Nothing here ever shows a dialog, and nothing makes a second key where one could not be read:
 *   MLK_KS_ERR_UNAVAILABLE  the system store can't be opened now (locked, or it refuses); the key may well be there
 *   MLK_KS_ERR_NOT_FOUND    the store answers, and has no such key
 *   MLK_KS_ERR_AUTH_FAILED  the kept bytes are not what the store made
 */
#ifndef MONOID_LINK_SECRET_STORE_H
#define MONOID_LINK_SECRET_STORE_H

#include "keystore_common.h"

#define MLK_SECRET_KEY_LEN 32
#define MLK_SECRET_BLOB_CAP 1024

int32_t mlk_secret_wrap(const char *slot, int64_t slot_len, const uint8_t *key, uint8_t *out, int64_t out_cap, int64_t *out_len);
int32_t mlk_secret_unwrap(const char *slot, int64_t slot_len, const uint8_t *blob, int64_t blob_len, uint8_t *out_key);
/* Forgets the key. MLK_KS_OK too when there is none. */
int32_t mlk_secret_forget(const char *slot, int64_t slot_len);

static inline int mlk_slot_ok(const char *slot, int64_t n) {
  if (!slot || n <= 0 || n > 64) return 0;
  for (int64_t i = 0; i < n; i++) {
    char c = slot[i];
    if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return 0;
  }
  return 1;
}

static inline void mlk_wipe(void *p, size_t n) {
  volatile uint8_t *b = (volatile uint8_t *)p;
  while (n--) *b++ = 0;
}

#endif

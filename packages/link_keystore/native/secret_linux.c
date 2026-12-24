// Linux: the key as it is, for a 0600 file (secret_store.h).
#include <string.h>
#include "secret_store.h"

int32_t mlk_secret_wrap(const char *slot, int64_t slot_len, const uint8_t *key, uint8_t *out, int64_t out_cap, int64_t *out_len) {
  if (!mlk_slot_ok(slot, slot_len) || !key || !out || !out_len || out_cap < MLK_SECRET_KEY_LEN) return MLK_KS_ERR_BAD_ARG;
  memcpy(out, key, MLK_SECRET_KEY_LEN);
  *out_len = MLK_SECRET_KEY_LEN;
  return MLK_KS_OK;
}

int32_t mlk_secret_unwrap(const char *slot, int64_t slot_len, const uint8_t *blob, int64_t blob_len, uint8_t *out_key) {
  if (!mlk_slot_ok(slot, slot_len) || !out_key) return MLK_KS_ERR_BAD_ARG;
  if (!blob || blob_len != MLK_SECRET_KEY_LEN) return MLK_KS_ERR_AUTH_FAILED;
  memcpy(out_key, blob, MLK_SECRET_KEY_LEN);
  return MLK_KS_OK;
}

int32_t mlk_secret_forget(const char *slot, int64_t slot_len) {
  // (it goes with its file)
  return mlk_slot_ok(slot, slot_len) ? MLK_KS_OK : MLK_KS_ERR_BAD_ARG;
}

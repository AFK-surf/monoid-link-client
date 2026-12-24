// Windows: the key sealed by DPAPI for this Windows user (secret_store.h). The slot is its entropy, so one key's bytes
// never open as another's.
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <dpapi.h>
#include <winerror.h>
#include <string.h>
#include "secret_store.h"

int32_t mlk_secret_wrap(const char *slot, int64_t slot_len, const uint8_t *key, uint8_t *out, int64_t out_cap, int64_t *out_len) {
  if (!mlk_slot_ok(slot, slot_len) || !key || !out || !out_len) return MLK_KS_ERR_BAD_ARG;
  *out_len = 0;
  DATA_BLOB in = {MLK_SECRET_KEY_LEN, (BYTE *)key};
  DATA_BLOB salt = {(DWORD)slot_len, (BYTE *)slot};
  DATA_BLOB sealed = {0, NULL};
  if (!CryptProtectData(&in, L"monoid.link", &salt, NULL, NULL, CRYPTPROTECT_UI_FORBIDDEN, &sealed)) return MLK_KS_ERR_UNAVAILABLE;
  int32_t rc = MLK_KS_ERR_INTERNAL;
  if ((int64_t)sealed.cbData <= out_cap) {
    memcpy(out, sealed.pbData, sealed.cbData);
    *out_len = (int64_t)sealed.cbData;
    rc = MLK_KS_OK;
  }
  LocalFree(sealed.pbData);
  return rc;
}

int32_t mlk_secret_unwrap(const char *slot, int64_t slot_len, const uint8_t *blob, int64_t blob_len, uint8_t *out_key) {
  if (!mlk_slot_ok(slot, slot_len) || !out_key) return MLK_KS_ERR_BAD_ARG;
  if (!blob || blob_len <= 0 || blob_len > MLK_SECRET_BLOB_CAP) return MLK_KS_ERR_AUTH_FAILED;
  DATA_BLOB in = {(DWORD)blob_len, (BYTE *)blob};
  DATA_BLOB salt = {(DWORD)slot_len, (BYTE *)slot};
  DATA_BLOB plain = {0, NULL};
  if (!CryptUnprotectData(&in, NULL, &salt, NULL, NULL, CRYPTPROTECT_UI_FORBIDDEN, &plain)) {
    switch (GetLastError()) {
      case ERROR_INVALID_DATA:
      case ERROR_INVALID_PARAMETER:
        return MLK_KS_ERR_AUTH_FAILED;
      case (DWORD)NTE_BAD_KEY_STATE:
        // Sealed by another Windows user or on another computer: unlocking this one would not help.
        return MLK_KS_ERR_NOT_FOUND;
      default:
        return MLK_KS_ERR_UNAVAILABLE;
    }
  }
  int32_t rc = MLK_KS_ERR_AUTH_FAILED;
  if (plain.cbData == MLK_SECRET_KEY_LEN) {
    memcpy(out_key, plain.pbData, MLK_SECRET_KEY_LEN);
    rc = MLK_KS_OK;
  }
  mlk_wipe(plain.pbData, plain.cbData);
  LocalFree(plain.pbData);
  return rc;
}

int32_t mlk_secret_forget(const char *slot, int64_t slot_len) {
  // (it goes with its file)
  return mlk_slot_ok(slot, slot_len) ? MLK_KS_OK : MLK_KS_ERR_BAD_ARG;
}

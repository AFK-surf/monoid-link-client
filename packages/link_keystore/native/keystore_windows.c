// Windows CNG / TPM (ncrypt.h) P-256 user-presence bridge.
// Currently Windows does not create TPM approval keys: `mlk_ks_capabilities` reports
// `hw_backed = 0` / `biometric = 0`, `mlk_ks_hw_presence` reports `MLK_HW_OS_KEYRING`,
// and `mlk_ks_generate_p256` returns `MLK_KS_ERR_UNAVAILABLE` so new identities use
// software P-256 sealed with Windows DPAPI (`os_keyring`) without legacy CNG password dialogs.
// Legacy `mlk_ks_sign_p256_es256` stays unchanged so any previously created TPM key keeps
// its original verification policy and presence prompt at approval time.
// Future user-presence signing on Windows should use WinRT Windows Hello
// (`KeyCredentialManager` / `UserConsentVerifier`) and prompt only at approval time.
// Avoids MSVC macro collisions (no small/hyper/near/far/interface/min/max/ERROR/IN/OUT/OPTIONAL).
// NOTE: Syntax-checked via `zig cc -target x86_64-windows-gnu -c`;
// MUST be verified with real MSVC / Windows SDK headers before Windows release.
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <bcrypt.h>
#include <ncrypt.h>
#include <stdlib.h>
#include <string.h>
#include "keystore_common.h"

#ifndef MS_PLATFORM_CRYPTO_PROVIDER
#define MS_PLATFORM_CRYPTO_PROVIDER L"Microsoft Platform Crypto Provider"
#endif
#ifndef NCRYPT_ECDSA_P256_ALGORITHM
#define NCRYPT_ECDSA_P256_ALGORITHM L"ECDSA_P256"
#endif
#ifndef NCRYPT_ECCPUBLIC_BLOB
#define NCRYPT_ECCPUBLIC_BLOB L"ECCPUBLICBLOB"
#endif
#ifndef BCRYPT_SHA256_ALGORITHM
#define BCRYPT_SHA256_ALGORITHM L"SHA256"
#endif

static wchar_t *mlk_to_wide(const char *prefix, const char *s, int64_t len) {
  if (!s || len < 0) return NULL;
  int prefix_len = prefix ? (int)strlen(prefix) : 0;
  size_t total_utf8 = (size_t)prefix_len + (size_t)len;
  char *utf8 = (char *)malloc(total_utf8 + 1);
  if (!utf8) return NULL;
  if (prefix_len > 0) memcpy(utf8, prefix, (size_t)prefix_len);
  if (len > 0) memcpy(utf8 + prefix_len, s, (size_t)len);
  utf8[total_utf8] = '\0';
  int wlen = MultiByteToWideChar(CP_UTF8, 0, utf8, -1, NULL, 0);
  if (wlen <= 0) {
    free(utf8);
    return NULL;
  }
  wchar_t *wbuf = (wchar_t *)malloc((size_t)wlen * sizeof(wchar_t));
  if (!wbuf) {
    free(utf8);
    return NULL;
  }
  MultiByteToWideChar(CP_UTF8, 0, utf8, -1, wbuf, wlen);
  free(utf8);
  return wbuf;
}

static int32_t mlk_open_tpm_ksp(NCRYPT_PROV_HANDLE *out_prov) {
  SECURITY_STATUS st = NCryptOpenStorageProvider(out_prov, MS_PLATFORM_CRYPTO_PROVIDER, 0);
  return (st == ERROR_SUCCESS) ? 1 : 0;
}

int32_t mlk_ks_platform_id(void) {
  return MLK_PLAT_WINDOWS;
}

int32_t mlk_ks_hw_presence(void) {
  return MLK_HW_OS_KEYRING;
}

int32_t mlk_ks_capabilities(int32_t *out_hw_backed, int32_t *out_biometric) {
  /* Do not create TPM approval keys via legacy CNG UI policies; honestly report os_keyring. */
  if (out_hw_backed) *out_hw_backed = 0;
  /* Windows Hello UserConsentVerifier requires WinRT; report 0 from pure C core probe. */
  if (out_biometric) *out_biometric = 0;
  return MLK_KS_OK;
}

static int32_t mlk_sha256_bytes(const uint8_t *msg, int64_t msg_len, uint8_t digest[32]) {
  BCRYPT_ALG_HANDLE alg = NULL;
  if (BCryptOpenAlgorithmProvider(&alg, BCRYPT_SHA256_ALGORITHM, NULL, 0) != 0) {
    return MLK_KS_ERR_INTERNAL;
  }
  NTSTATUS st = BCryptHash(alg, NULL, 0, (PUCHAR)msg, (ULONG)msg_len, digest, 32);
  BCryptCloseAlgorithmProvider(alg, 0);
  return (st == 0) ? MLK_KS_OK : MLK_KS_ERR_INTERNAL;
}

static void mlk_apply_ui_policy(NCRYPT_KEY_HANDLE key, const wchar_t *desc) {
  NCRYPT_UI_POLICY ui_policy;
  memset(&ui_policy, 0, sizeof(ui_policy));
  ui_policy.dwVersion = 1;
  ui_policy.dwFlags = NCRYPT_UI_FORCE_HIGH_PROTECTION_FLAG;
  ui_policy.pszFriendlyName = L"monoid.link Approval Key";
  ui_policy.pszCreationTitle = L"monoid.link Approval Verification";
  ui_policy.pszDescription = desc ? desc : L"Confirm user presence to sign approval";
  (void)NCryptSetProperty(key, NCRYPT_UI_POLICY_PROPERTY, (PBYTE)&ui_policy, sizeof(ui_policy), 0);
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
  if (out_hw_used) *out_hw_used = 0;
  /* Skip TPM key creation until WinRT Windows Hello is wired; caller uses DPAPI os_keyring. */
  return MLK_KS_ERR_UNAVAILABLE;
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
  uint8_t digest[32];
  if (mlk_sha256_bytes(msg, msg_len, digest) != MLK_KS_OK) {
    return MLK_KS_ERR_INTERNAL;
  }
  wchar_t *wname = mlk_to_wide("monoid.link.approval.", key_id, key_id_len);
  if (!wname) return MLK_KS_ERR_INTERNAL;

  NCRYPT_PROV_HANDLE prov = 0;
  NCRYPT_KEY_HANDLE key = 0;
  if (!mlk_open_tpm_ksp(&prov)) {
    free(wname);
    return MLK_KS_ERR_UNAVAILABLE;
  }
  if (NCryptOpenKey(prov, &key, wname, 0, 0) != ERROR_SUCCESS) {
    NCryptFreeObject(prov);
    free(wname);
    return MLK_KS_ERR_NOT_FOUND;
  }
  free(wname);

  /* Enforce high-protection user prompt policy before signing (never silently bypass). */
  if (prompt && prompt_len > 0) {
    wchar_t *wprompt = mlk_to_wide("", prompt, prompt_len);
    if (wprompt) {
      mlk_apply_ui_policy(key, wprompt);
      free(wprompt);
    }
  }

  /* CNG ECDSA signatures are already raw IEEE P1363 (r || s, 64 bytes). */
  DWORD sig_len = 0;
  SECURITY_STATUS st = NCryptSignHash(key, NULL, digest, sizeof(digest), out_sig, MLK_P256_SIG_LEN, &sig_len, 0);
  NCryptFreeObject(key);
  NCryptFreeObject(prov);
  if (st != ERROR_SUCCESS || sig_len != MLK_P256_SIG_LEN) {
    return (st == NTE_USER_CANCELLED) ? MLK_KS_ERR_CANCELLED : MLK_KS_ERR_AUTH_FAILED;
  }
  return MLK_KS_OK;
}

int32_t mlk_ks_scan_qr(char *out_buf, int64_t out_cap, int64_t *out_len) {
  (void)out_buf;
  (void)out_cap;
  if (out_len) *out_len = 0;
  return MLK_KS_ERR_UNAVAILABLE;
}

/*
 * monoid.link 5-platform hardware P-256 user-presence bridge ABI.
 *
 * Canonical wire formats (v1.0 P-256 ABI):
 * - P-256 public key: 65-byte uncompressed SEC1 (0x04 || x_32B || y_32B)
 * - P-256 signature:  64-byte IEEE P1363 (r_32B || s_32B)
 *
 * Platform IDs:
 *   1 = native_windows  (CNG / TPM ncrypt.h + Windows Hello)
 *   2 = native_linux    (no hardware P-256 bridge; reports os_keyring)
 *   3 = native_macos    (Security.framework + LocalAuthentication)
 *   4 = native_android  (JNI AndroidKeyStore StrongBox/TEE + BiometricPrompt)
 *   5 = native_ios      (Security.framework + LocalAuthentication)
 *
 * Honest hw_presence tiers:
 *   1 = secure_enclave
 *   2 = strongbox_tee
 *   3 = tpm_hello
 *   4 = os_keyring
 *
 * Note: Never fake hardware attestation. `mlk_ks_capabilities` reports both
 * the platform target tier and `out_hw_backed` (1 only when hardware key
 * isolation was actually verified at runtime; 0 on software/keyring fallback).
 */
#ifndef MONOID_LINK_KEYSTORE_COMMON_H
#define MONOID_LINK_KEYSTORE_COMMON_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

enum {
  MLK_KS_OK = 0,
  MLK_KS_ERR_UNAVAILABLE = -1,
  MLK_KS_ERR_CANCELLED = -2,
  MLK_KS_ERR_AUTH_FAILED = -3,
  MLK_KS_ERR_NOT_FOUND = -4,
  MLK_KS_ERR_BAD_ARG = -5,
  MLK_KS_ERR_INTERNAL = -7,
  MLK_KS_ERR_PERMISSION = -8
};

enum {
  MLK_PLAT_WINDOWS = 1,
  MLK_PLAT_LINUX = 2,
  MLK_PLAT_MACOS = 3,
  MLK_PLAT_ANDROID = 4,
  MLK_PLAT_IOS = 5
};

enum {
  MLK_HW_SECURE_ENCLAVE = 1,
  MLK_HW_STRONGBOX_TEE = 2,
  MLK_HW_TPM_HELLO = 3,
  MLK_HW_OS_KEYRING = 4
};

#define MLK_P256_PUB_LEN 65
#define MLK_P256_SIG_LEN 64

/* Platform identifier (MLK_PLAT_*). */
int32_t mlk_ks_platform_id(void);

/* Honest hw_presence tier (MLK_HW_*). */
int32_t mlk_ks_hw_presence(void);

/*
 * Query runtime keystore capabilities.
 * Returns MLK_KS_OK.
 * out_hw_backed: 1 if hardware-backed P-256 + user presence is verified live, 0 otherwise.
 * out_biometric: 1 if OS biometric/Hello presence prompt is available, 0 otherwise.
 */
int32_t mlk_ks_capabilities(int32_t *out_hw_backed, int32_t *out_biometric);

/*
 * Generate (or load existing) P-256 approval key bound to `key_id`.
 * out_pub: must hold at least MLK_P256_PUB_LEN (65) bytes.
 * out_hw_used: set to 1 if created in hardware (SE/StrongBox/TEE/TPM), 0 if software fallback.
 */
int32_t mlk_ks_generate_p256(
    const char *key_id,
    int64_t key_id_len,
    uint8_t *out_pub,
    int64_t out_pub_cap,
    int32_t *out_hw_used);

/*
 * Sign arbitrary message bytes using ES256 (SHA-256 + P-256) with user-presence prompt.
 * out_sig: 64-byte IEEE P1363 (r || s).
 */
int32_t mlk_ks_sign_p256_es256(
    const char *key_id,
    int64_t key_id_len,
    const char *prompt,
    int64_t prompt_len,
    const uint8_t *msg,
    int64_t msg_len,
    uint8_t *out_sig,
    int64_t out_sig_cap);

/*
 * Present a native camera QR code scanner (iOS AVFoundation / Android Camera2 Activity).
 * Writes UTF-8 bytes into out_buf (not null-terminated) and sets *out_len.
 * Honestly returns MLK_KS_ERR_UNAVAILABLE on desktop/simulator/no-camera,
 * MLK_KS_ERR_PERMISSION when camera permission is denied,
 * and MLK_KS_ERR_CANCELLED if the user dismisses the scanner.
 */
int32_t mlk_ks_scan_qr(char *out_buf, int64_t out_cap, int64_t *out_len);

/*
 * Decode a QR code from an 8-bit grayscale (YUV Luma) image buffer using built-in quirc.
 * `stride` must be >= `width` (or pass 0 to default to `width`).
 * Returns MLK_KS_OK and sets *out_len on success, MLK_KS_ERR_NOT_FOUND if no QR code decoded.
 */
int32_t mlk_qr_decode_luma(
    const uint8_t *luma,
    int32_t width,
    int32_t height,
    int32_t stride,
    char *out_buf,
    int64_t out_cap,
    int64_t *out_len);

/*
 * Convert an ASN.1 DER-encoded ECDSA P-256 signature into canonical 64-byte IEEE P1363 (r || s).
 * Shared helper for Apple Security.framework and Android JCA.
 */
static inline int32_t mlk_der_to_p1363_p256(const uint8_t *der, size_t der_len, uint8_t out[64]) {
  if (!der || !out || der_len < 8 || der[0] != 0x30) return MLK_KS_ERR_BAD_ARG;
  size_t pos = 1;
  size_t seq_len = 0;
  if ((der[pos] & 0x80) == 0) {
    seq_len = der[pos++];
  } else if (der[pos] == 0x81 && pos + 1 < der_len) {
    pos++;
    seq_len = der[pos++];
  } else {
    return MLK_KS_ERR_BAD_ARG;
  }
  if (pos + seq_len > der_len) return MLK_KS_ERR_BAD_ARG;
  for (int i = 0; i < 64; i++) out[i] = 0;

  for (int part = 0; part < 2; part++) {
    if (pos + 2 > der_len || der[pos] != 0x02) return MLK_KS_ERR_BAD_ARG;
    pos++;
    size_t len = der[pos++];
    if (len == 0 || pos + len > der_len) return MLK_KS_ERR_BAD_ARG;
    const uint8_t *src = der + pos;
    pos += len;
    while (len > 32 && *src == 0x00) {
      src++;
      len--;
    }
    if (len > 32) return MLK_KS_ERR_BAD_ARG;
    size_t dst_off = (size_t)part * 32 + (32 - len);
    for (size_t j = 0; j < len; j++) out[dst_off + j] = src[j];
  }
  return (pos == der_len) ? MLK_KS_OK : MLK_KS_ERR_BAD_ARG;
}

#ifdef __cplusplus
}
#endif

#endif /* MONOID_LINK_KEYSTORE_COMMON_H */

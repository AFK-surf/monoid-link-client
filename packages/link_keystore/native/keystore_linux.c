// Linux P-256 user-presence bridge:
// - No hardware-isolated P-256 backend exists here, so generate/sign return
//   MLK_KS_ERR_UNAVAILABLE instead of silently substituting a software key.
// - Honestly reports hw_presence = MLK_HW_OS_KEYRING (out_hw_backed = 0, out_biometric = 0).
#include <stdint.h>
#include "keystore_common.h"

int32_t mlk_ks_platform_id(void) {
  return MLK_PLAT_LINUX;
}

int32_t mlk_ks_hw_presence(void) {
  return MLK_HW_OS_KEYRING;
}

int32_t mlk_ks_capabilities(int32_t *out_hw_backed, int32_t *out_biometric) {
  /* Honest reporting: Linux has no hardware-isolated P-256 backend. */
  if (out_hw_backed) *out_hw_backed = 0;
  if (out_biometric) *out_biometric = 0;
  return MLK_KS_OK;
}

int32_t mlk_ks_generate_p256(
    const char *key_id,
    int64_t key_id_len,
    uint8_t *out_pub,
    int64_t out_pub_cap,
    int32_t *out_hw_used) {
  (void)key_id;
  (void)key_id_len;
  (void)out_pub;
  (void)out_pub_cap;
  if (out_hw_used) *out_hw_used = 0;
  /* Pure Linux fallback delegates software P-256 key generation to Pion `crypto`. */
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
  (void)key_id;
  (void)key_id_len;
  (void)prompt;
  (void)prompt_len;
  (void)msg;
  (void)msg_len;
  (void)out_sig;
  (void)out_sig_cap;
  return MLK_KS_ERR_UNAVAILABLE;
}

int32_t mlk_ks_scan_qr(char *out_buf, int64_t out_cap, int64_t *out_len) {
  (void)out_buf;
  (void)out_cap;
  if (out_len) *out_len = 0;
  return MLK_KS_ERR_UNAVAILABLE;
}

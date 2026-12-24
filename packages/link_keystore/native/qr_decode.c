/*
 * Built-in pure C99 QR decoder wrapping ISC-licensed quirc (no external app dependency).
 * Consumes 8-bit grayscale (YUV Y-plane / Luma) buffers from Android Camera2 ImageReader.
 */
#include <stdint.h>
#include <string.h>
#include "keystore_common.h"
#include "quirc/quirc.h"

int32_t mlk_qr_decode_luma(
    const uint8_t *luma,
    int32_t width,
    int32_t height,
    int32_t stride,
    char *out_buf,
    int64_t out_cap,
    int64_t *out_len) {
  if (out_len) *out_len = 0;
  if (!luma || width <= 0 || height <= 0 || !out_buf || out_cap <= 0 || !out_len) {
    return MLK_KS_ERR_BAD_ARG;
  }
  if (width > 4096 || height > 4096) {
    return MLK_KS_ERR_BAD_ARG;
  }
  int32_t row_stride = (stride > 0) ? stride : width;
  if (row_stride < width) {
    return MLK_KS_ERR_BAD_ARG;
  }

  struct quirc *q = quirc_new();
  if (!q) {
    return MLK_KS_ERR_INTERNAL;
  }
  if (quirc_resize(q, width, height) < 0) {
    quirc_destroy(q);
    return MLK_KS_ERR_INTERNAL;
  }

  int iw = 0;
  int ih = 0;
  uint8_t *dst = quirc_begin(q, &iw, &ih);
  if (!dst || iw != width || ih != height) {
    quirc_end(q);
    quirc_destroy(q);
    return MLK_KS_ERR_INTERNAL;
  }
  for (int32_t y = 0; y < height; y++) {
    memcpy(dst + (size_t)y * (size_t)width, luma + (size_t)y * (size_t)row_stride, (size_t)width);
  }
  quirc_end(q);

  int count = quirc_count(q);
  int32_t rc = MLK_KS_ERR_NOT_FOUND;
  for (int i = 0; i < count; i++) {
    struct quirc_code code;
    struct quirc_data data;
    quirc_extract(q, i, &code);
    quirc_decode_error_t derr = quirc_decode(&code, &data);
    if (derr == QUIRC_ERROR_DATA_ECC) {
      quirc_flip(&code);
      derr = quirc_decode(&code, &data);
    }
    if (derr == QUIRC_SUCCESS && data.payload_len > 0) {
      if ((int64_t)data.payload_len <= out_cap) {
        memcpy(out_buf, data.payload, (size_t)data.payload_len);
        *out_len = (int64_t)data.payload_len;
        rc = MLK_KS_OK;
      } else {
        rc = MLK_KS_ERR_INTERNAL;
      }
      break;
    }
  }

  quirc_destroy(q);
  return rc;
}

// macOS and iOS: the key is a generic password in the Keychain (secret_store.h).
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#import <TargetConditionals.h>
#if TARGET_OS_OSX
#include <pthread.h>
#endif
#include <string.h>
#include "secret_store.h"

// (a test names its own, so it never touches what an app kept)
#ifndef MLK_SECRET_SERVICE
#define MLK_SECRET_SERVICE @"link.monoid.local-keys"
#endif

#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
// The Mac's older keychain ignores kSecUseAuthenticationUIFail for an item another build made, and asks the person:
// interaction is off around each call, so such an item is refused instead.
static OSStatus mlk_quiet(OSStatus (^call)(void)) {
#if TARGET_OS_OSX
  static pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;
  pthread_mutex_lock(&lock);
  Boolean was = true;
  OSStatus st = SecKeychainGetUserInteractionAllowed(&was);
  if (st == errSecSuccess) st = SecKeychainSetUserInteractionAllowed(false);
  if (st == errSecSuccess) {
    st = call();
    SecKeychainSetUserInteractionAllowed(was);
  }
  pthread_mutex_unlock(&lock);
  return st;
#else
  return call();
#endif
}

static NSMutableDictionary *mlk_item(const char *slot, int64_t slot_len) {
  NSString *account = [[NSString alloc] initWithBytes:slot length:(NSUInteger)slot_len encoding:NSASCIIStringEncoding];
  return [@{
    (id)kSecClass : (id)kSecClassGenericPassword,
    (id)kSecAttrService : MLK_SECRET_SERVICE,
    (id)kSecAttrAccount : account,
    (id)kSecUseAuthenticationUI : (id)kSecUseAuthenticationUIFail,
  } mutableCopy];
}
#pragma clang diagnostic pop

int32_t mlk_secret_wrap(const char *slot, int64_t slot_len, const uint8_t *key, uint8_t *out, int64_t out_cap, int64_t *out_len) {
  (void)out;
  (void)out_cap;
  if (!mlk_slot_ok(slot, slot_len) || !key || !out_len) return MLK_KS_ERR_BAD_ARG;
  *out_len = 0;
  @autoreleasepool {
    NSMutableDictionary *q = mlk_item(slot, slot_len);
    NSMutableData *value = [NSMutableData dataWithBytes:key length:MLK_SECRET_KEY_LEN];
    q[(id)kSecValueData] = value;
    q[(id)kSecAttrAccessible] = (id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly;
    // (a slot is new each time, so an item already there is a fault, never written over)
    OSStatus st = mlk_quiet(^{ return SecItemAdd((__bridge CFDictionaryRef)q, NULL); });
    mlk_wipe(value.mutableBytes, value.length);
    return st == errSecSuccess ? MLK_KS_OK : MLK_KS_ERR_UNAVAILABLE;
  }
}

int32_t mlk_secret_unwrap(const char *slot, int64_t slot_len, const uint8_t *blob, int64_t blob_len, uint8_t *out_key) {
  (void)blob;
  (void)blob_len;
  if (!mlk_slot_ok(slot, slot_len) || !out_key) return MLK_KS_ERR_BAD_ARG;
  @autoreleasepool {
    NSMutableDictionary *q = mlk_item(slot, slot_len);
    q[(id)kSecReturnData] = @YES;
    q[(id)kSecMatchLimit] = (id)kSecMatchLimitOne;
    __block CFTypeRef found = NULL;
    OSStatus st = mlk_quiet(^{ return SecItemCopyMatching((__bridge CFDictionaryRef)q, &found); });
    if (st == errSecItemNotFound) return MLK_KS_ERR_NOT_FOUND;
    if (st != errSecSuccess || !found) return MLK_KS_ERR_UNAVAILABLE;
    NSData *value = (__bridge_transfer NSData *)found;
    if (value.length != MLK_SECRET_KEY_LEN) return MLK_KS_ERR_AUTH_FAILED;
    memcpy(out_key, value.bytes, MLK_SECRET_KEY_LEN);
    return MLK_KS_OK;
  }
}

int32_t mlk_secret_forget(const char *slot, int64_t slot_len) {
  if (!mlk_slot_ok(slot, slot_len)) return MLK_KS_ERR_BAD_ARG;
  @autoreleasepool {
    NSMutableDictionary *q = mlk_item(slot, slot_len);
    OSStatus st = mlk_quiet(^{ return SecItemDelete((__bridge CFDictionaryRef)q); });
    return st == errSecSuccess || st == errSecItemNotFound ? MLK_KS_OK : MLK_KS_ERR_UNAVAILABLE;
  }
}

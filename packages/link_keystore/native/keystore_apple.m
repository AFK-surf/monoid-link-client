// macOS & iOS Secure Enclave P-256 user-presence bridge.
// Uses Security.framework + LocalAuthentication. Reports honest runtime hw_backed status:
// Secure Enclave is used whenever available on device; simulators/VMs without SE return
// out_hw_used=0 rather than fabricating hardware attestation.
#import <Foundation/Foundation.h>
#import <LocalAuthentication/LocalAuthentication.h>
#import <Security/Security.h>
#import <TargetConditionals.h>
#if TARGET_OS_IPHONE
#import <AVFoundation/AVFoundation.h>
#import <UIKit/UIKit.h>
#endif
#include <string.h>
#include "keystore_common.h"

static NSString *mlk_ns_str(const char *s, int64_t len) {
  if (!s || len <= 0) return @"";
  return [[NSString alloc] initWithBytes:s length:(NSUInteger)len encoding:NSUTF8StringEncoding] ?: @"";
}

static NSData *mlk_key_tag(const char *key_id, int64_t key_id_len) {
  NSString *full = [NSString stringWithFormat:@"link.monoid.approval.%@", mlk_ns_str(key_id, key_id_len)];
  return [full dataUsingEncoding:NSUTF8StringEncoding];
}

int32_t mlk_ks_platform_id(void) {
#if TARGET_OS_IPHONE
  return MLK_PLAT_IOS;
#else
  return MLK_PLAT_MACOS;
#endif
}

static int32_t mlk_has_biometry(void) {
  @autoreleasepool {
    LAContext *ctx = [[LAContext alloc] init];
    NSError *err = nil;
    BOOL ok = [ctx canEvaluatePolicy:LAPolicyDeviceOwnerAuthenticationWithBiometrics error:&err];
    return ok ? 1 : 0;
  }
}

static int32_t mlk_probe_secure_enclave(void) {
#if TARGET_OS_SIMULATOR
  return 0;
#else
  @autoreleasepool {
    CFErrorRef err = NULL;
    SecAccessControlRef ac = SecAccessControlCreateWithFlags(
        kCFAllocatorDefault,
        kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        kSecAccessControlPrivateKeyUsage,
        &err);
    if (!ac) {
      if (err) CFRelease(err);
      return 0;
    }
    NSDictionary *attrs = @{
      (id)kSecAttrKeyType : (id)kSecAttrKeyTypeECSECPrimeRandom,
      (id)kSecAttrKeySizeInBits : @256,
      (id)kSecAttrTokenID : (id)kSecAttrTokenIDSecureEnclave,
      (id)kSecPrivateKeyAttrs : @{
        (id)kSecAttrIsPermanent : @NO,
        (id)kSecAttrAccessControl : (__bridge id)ac,
      },
    };
    SecKeyRef probe = SecKeyCreateRandomKey((__bridge CFDictionaryRef)attrs, &err);
    CFRelease(ac);
    if (probe) {
      CFRelease(probe);
      return 1;
    }
    if (err) CFRelease(err);
    return 0;
  }
#endif
}

int32_t mlk_ks_hw_presence(void) {
  return mlk_probe_secure_enclave() ? MLK_HW_SECURE_ENCLAVE : MLK_HW_OS_KEYRING;
}

int32_t mlk_ks_capabilities(int32_t *out_hw_backed, int32_t *out_biometric) {
  if (out_hw_backed) *out_hw_backed = mlk_probe_secure_enclave();
  if (out_biometric) *out_biometric = mlk_has_biometry();
  return MLK_KS_OK;
}

static SecKeyRef mlk_load_private_key(NSData *tag, NSString *prompt) {
  NSMutableDictionary *query = [@{
    (id)kSecClass : (id)kSecClassKey,
    (id)kSecAttrApplicationTag : tag,
    (id)kSecAttrKeyType : (id)kSecAttrKeyTypeECSECPrimeRandom,
    (id)kSecReturnRef : @YES,
  } mutableCopy];
  if (prompt && prompt.length > 0) {
    LAContext *ctx = [[LAContext alloc] init];
    ctx.localizedReason = prompt;
    query[(id)kSecUseAuthenticationContext] = ctx;
  }
  SecKeyRef key = NULL;
  OSStatus st = SecItemCopyMatching((__bridge CFDictionaryRef)query, (CFTypeRef *)&key);
  if (st != errSecSuccess) return NULL;
  return key;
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
  @autoreleasepool {
    NSData *tag = mlk_key_tag(key_id, key_id_len);
    SecKeyRef priv = mlk_load_private_key(tag, nil);
    int32_t hw_used = 0;

    if (!priv) {
      CFErrorRef err = NULL;
      SecAccessControlCreateFlags flags = kSecAccessControlPrivateKeyUsage;
      if (mlk_has_biometry()) {
        flags |= kSecAccessControlBiometryCurrentSet;
      }
      SecAccessControlRef ac = SecAccessControlCreateWithFlags(
          kCFAllocatorDefault,
          kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
          flags,
          &err);
      if (ac) {
        NSDictionary *seAttrs = @{
          (id)kSecAttrKeyType : (id)kSecAttrKeyTypeECSECPrimeRandom,
          (id)kSecAttrKeySizeInBits : @256,
          (id)kSecAttrTokenID : (id)kSecAttrTokenIDSecureEnclave,
          (id)kSecPrivateKeyAttrs : @{
            (id)kSecAttrIsPermanent : @YES,
            (id)kSecAttrApplicationTag : tag,
            (id)kSecAttrAccessControl : (__bridge id)ac,
          },
        };
        priv = SecKeyCreateRandomKey((__bridge CFDictionaryRef)seAttrs, &err);
        if (priv) {
          hw_used = 1;
        } else if (err) {
          CFRelease(err);
          err = NULL;
        }
        CFRelease(ac);
      } else if (err) {
        CFRelease(err);
        err = NULL;
      }

      if (!priv) {
        // Refuse to create permanent software Keychain keys when Secure Enclave is unavailable.
        return MLK_KS_ERR_UNAVAILABLE;
      }
    } else {
      hw_used = mlk_probe_secure_enclave();
    }

    SecKeyRef pub = SecKeyCopyPublicKey(priv);
    CFRelease(priv);
    if (!pub) return MLK_KS_ERR_INTERNAL;

    CFErrorRef err = NULL;
    CFDataRef pubData = SecKeyCopyExternalRepresentation(pub, &err);
    CFRelease(pub);
    if (!pubData) {
      if (err) CFRelease(err);
      return MLK_KS_ERR_INTERNAL;
    }
    NSData *nsPub = (__bridge_transfer NSData *)pubData;
    if (nsPub.length != MLK_P256_PUB_LEN) return MLK_KS_ERR_INTERNAL;
    memcpy(out_pub, nsPub.bytes, MLK_P256_PUB_LEN);
    if (out_hw_used) *out_hw_used = hw_used;
    return MLK_KS_OK;
  }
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
  @autoreleasepool {
    NSData *tag = mlk_key_tag(key_id, key_id_len);
    NSString *reason = mlk_ns_str(prompt, prompt_len);
    SecKeyRef priv = mlk_load_private_key(tag, reason);
    if (!priv) return MLK_KS_ERR_NOT_FOUND;

    NSData *msgData = [NSData dataWithBytes:msg length:(NSUInteger)msg_len];
    CFErrorRef err = NULL;
    CFDataRef sigDer = SecKeyCreateSignature(
        priv,
        kSecKeyAlgorithmECDSASignatureMessageX962SHA256,
        (__bridge CFDataRef)msgData,
        &err);
    CFRelease(priv);
    if (!sigDer) {
      int32_t code = MLK_KS_ERR_INTERNAL;
      if (err) {
        CFIndex c = CFErrorGetCode(err);
        if (c == errSecUserCanceled || c == LAErrorUserCancel) code = MLK_KS_ERR_CANCELLED;
        else if (c == errSecAuthFailed || c == LAErrorAuthenticationFailed) code = MLK_KS_ERR_AUTH_FAILED;
        CFRelease(err);
      }
      return code;
    }
    NSData *nsDer = (__bridge_transfer NSData *)sigDer;
    return mlk_der_to_p1363_p256((const uint8_t *)nsDer.bytes, nsDer.length, out_sig);
  }
}

#if TARGET_OS_IPHONE && !TARGET_OS_SIMULATOR
@interface MlkQrScannerVC : UIViewController <AVCaptureMetadataOutputObjectsDelegate>
@property (nonatomic, strong) AVCaptureSession *session;
@property (nonatomic, strong) AVCaptureVideoPreviewLayer *preview;
@property (nonatomic, copy) void (^completion)(int32_t rc, NSString *value);
@property (nonatomic, assign) BOOL finished;
@end

@implementation MlkQrScannerVC
- (void)finishWithCode:(int32_t)rc value:(NSString *)val {
  if (self.finished) return;
  self.finished = YES;
  [self.session stopRunning];
  void (^cb)(int32_t, NSString *) = self.completion;
  self.completion = nil;
  [self dismissViewControllerAnimated:YES completion:^{
    if (cb) cb(rc, val);
  }];
}

- (void)onCancel {
  [self finishWithCode:MLK_KS_ERR_CANCELLED value:nil];
}

- (void)viewDidLoad {
  [super viewDidLoad];
  self.view.backgroundColor = [UIColor blackColor];
  AVCaptureDevice *device = [AVCaptureDevice defaultDeviceWithMediaType:AVMediaTypeVideo];
  NSError *err = nil;
  AVCaptureDeviceInput *input = device ? [AVCaptureDeviceInput deviceInputWithDevice:device error:&err] : nil;
  if (!input) {
    dispatch_async(dispatch_get_main_queue(), ^{
      [self finishWithCode:MLK_KS_ERR_UNAVAILABLE value:nil];
    });
    return;
  }
  self.session = [[AVCaptureSession alloc] init];
  if ([self.session canAddInput:input]) {
    [self.session addInput:input];
  } else {
    dispatch_async(dispatch_get_main_queue(), ^{
      [self finishWithCode:MLK_KS_ERR_UNAVAILABLE value:nil];
    });
    return;
  }
  AVCaptureMetadataOutput *output = [[AVCaptureMetadataOutput alloc] init];
  if ([self.session canAddOutput:output]) {
    [self.session addOutput:output];
    [output setMetadataObjectsDelegate:self queue:dispatch_get_main_queue()];
    if ([output.availableMetadataObjectTypes containsObject:AVMetadataObjectTypeQRCode]) {
      output.metadataObjectTypes = @[AVMetadataObjectTypeQRCode];
    } else {
      dispatch_async(dispatch_get_main_queue(), ^{
        [self finishWithCode:MLK_KS_ERR_UNAVAILABLE value:nil];
      });
      return;
    }
  } else {
    dispatch_async(dispatch_get_main_queue(), ^{
      [self finishWithCode:MLK_KS_ERR_UNAVAILABLE value:nil];
    });
    return;
  }
  self.preview = [AVCaptureVideoPreviewLayer layerWithSession:self.session];
  self.preview.videoGravity = AVLayerVideoGravityResizeAspectFill;
  self.preview.frame = self.view.bounds;
  [self.view.layer addSublayer:self.preview];

  UIButton *cancelBtn = [UIButton buttonWithType:UIButtonTypeSystem];
  [cancelBtn setTitle:@"取消" forState:UIControlStateNormal];
  [cancelBtn setTitleColor:[UIColor whiteColor] forState:UIControlStateNormal];
  cancelBtn.backgroundColor = [[UIColor blackColor] colorWithAlphaComponent:0.55];
  cancelBtn.layer.cornerRadius = 18.0;
  cancelBtn.frame = CGRectMake(20.0, 56.0, 76.0, 36.0);
  [cancelBtn addTarget:self action:@selector(onCancel) forControlEvents:UIControlEventTouchUpInside];
  [self.view addSubview:cancelBtn];

  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    [self.session startRunning];
  });
}

- (void)viewDidLayoutSubviews {
  [super viewDidLayoutSubviews];
  self.preview.frame = self.view.bounds;
}

- (void)viewDidDisappear:(BOOL)animated {
  [super viewDidDisappear:animated];
  if (!self.finished) {
    self.finished = YES;
    [self.session stopRunning];
    void (^cb)(int32_t, NSString *) = self.completion;
    self.completion = nil;
    if (cb) cb(MLK_KS_ERR_CANCELLED, nil);
  }
}

- (void)captureOutput:(AVCaptureOutput *)output
    didOutputMetadataObjects:(NSArray<__kindof AVMetadataObject *> *)metadataObjects
              fromConnection:(AVCaptureConnection *)connection {
  (void)output;
  (void)connection;
  for (AVMetadataObject *obj in metadataObjects) {
    if ([obj isKindOfClass:[AVMetadataMachineReadableCodeObject class]]) {
      AVMetadataMachineReadableCodeObject *code = (AVMetadataMachineReadableCodeObject *)obj;
      if ([code.type isEqualToString:AVMetadataObjectTypeQRCode] && code.stringValue.length > 0) {
        [self finishWithCode:MLK_KS_OK value:code.stringValue];
        return;
      }
    }
  }
}
@end

static UIViewController *mlk_top_view_controller(void) {
  UIWindow *win = nil;
  for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
    if (scene.activationState == UISceneActivationStateForegroundActive &&
        [scene isKindOfClass:[UIWindowScene class]]) {
      for (UIWindow *w in ((UIWindowScene *)scene).windows) {
        if (w.isKeyWindow) {
          win = w;
          break;
        }
      }
      if (win) break;
    }
  }
  UIViewController *vc = win.rootViewController;
  while (vc.presentedViewController) {
    vc = vc.presentedViewController;
  }
  return vc;
}
#endif

int32_t mlk_ks_scan_qr(char *out_buf, int64_t out_cap, int64_t *out_len) {
  if (!out_buf || out_cap <= 0 || !out_len) {
    return MLK_KS_ERR_BAD_ARG;
  }
  *out_len = 0;
#if TARGET_OS_IPHONE && !TARGET_OS_SIMULATOR
  if ([NSThread isMainThread]) {
    // Must not deadlock main thread; callers should invoke via worker thread.
    return MLK_KS_ERR_UNAVAILABLE;
  }
  __block int32_t auth_ok = 0;
  AVAuthorizationStatus st = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeVideo];
  if (st == AVAuthorizationStatusAuthorized) {
    auth_ok = 1;
  } else if (st == AVAuthorizationStatusNotDetermined) {
    dispatch_semaphore_t perm_sem = dispatch_semaphore_create(0);
    [AVCaptureDevice requestAccessForMediaType:AVMediaTypeVideo completionHandler:^(BOOL granted) {
      auth_ok = granted ? 1 : 0;
      dispatch_semaphore_signal(perm_sem);
    }];
    dispatch_semaphore_wait(perm_sem, DISPATCH_TIME_FOREVER);
  }
  if (!auth_ok) {
    return MLK_KS_ERR_UNAVAILABLE;
  }
  __block int32_t rc = MLK_KS_ERR_UNAVAILABLE;
  __block NSString *scanned = nil;
  dispatch_semaphore_t sem = dispatch_semaphore_create(0);
  dispatch_async(dispatch_get_main_queue(), ^{
    UIViewController *top = mlk_top_view_controller();
    if (!top) {
      rc = MLK_KS_ERR_UNAVAILABLE;
      dispatch_semaphore_signal(sem);
      return;
    }
    MlkQrScannerVC *vc = [[MlkQrScannerVC alloc] init];
    vc.modalPresentationStyle = UIModalPresentationFullScreen;
    vc.completion = ^(int32_t done_rc, NSString *val) {
      rc = done_rc;
      scanned = val;
      dispatch_semaphore_signal(sem);
    };
    [top presentViewController:vc animated:YES completion:nil];
  });
  dispatch_semaphore_wait(sem, DISPATCH_TIME_FOREVER);
  if (rc == MLK_KS_OK && scanned.length > 0) {
    NSData *utf8 = [scanned dataUsingEncoding:NSUTF8StringEncoding];
    if (!utf8 || (int64_t)utf8.length > out_cap) {
      return MLK_KS_ERR_INTERNAL;
    }
    memcpy(out_buf, utf8.bytes, utf8.length);
    *out_len = (int64_t)utf8.length;
    return MLK_KS_OK;
  }
  return rc;
#else
  return MLK_KS_ERR_UNAVAILABLE;
#endif
}

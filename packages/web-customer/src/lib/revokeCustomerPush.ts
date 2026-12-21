import { clearStoredPushEndpoint, readStoredPushEndpoint, readPushBinding, revokeDevicePush, unsubscribeBrowserPush } from '@sadel/shared';
import { clearNativeFcmToken, readNativeFcmToken } from './native';
import { clearSubscriptionSecrets } from './subscriptionSecrets';

export async function revokeCustomerPush() {
  const key = 'sadel.customer';
  const jwt = localStorage.getItem(`${key}.token`);
  const endpoint = readStoredPushEndpoint(key);
  const fcmToken = readNativeFcmToken();
  const fcmBindingId = readPushBinding(key, 'fcm', fcmToken);
  const endpointBindingId = readPushBinding(key, 'web', endpoint);
  clearStoredPushEndpoint(key);
  clearNativeFcmToken();
  const workerBinding = await clearSubscriptionSecrets();
  await Promise.all([
    revokeDevicePush({ apiBase: '/api', jwt, endpoint, fcmToken, fcmBindingId, endpointBindingId, timeoutMs: 3500 }),
    ...(workerBinding ? [revokeDevicePush({ apiBase: '/api', jwt, endpoint: workerBinding.endpoint, endpointBindingId: workerBinding.bindingId, timeoutMs: 3500 })] : []),
    unsubscribeBrowserPush(),
  ]);
}

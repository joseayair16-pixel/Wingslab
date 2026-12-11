import { accountDeliverySecurityInterlockSatisfied } from './driver-delivery-account.interlock';

const lab = {
  WINGSLAB_DRIVER_DELIVERY_LAB: '1',
  WINGSLAB_ENVIRONMENT: 'local',
  WINGSLAB_PROFILE: 'container',
  WINGSLAB_RUNTIME_AUTHORIZED: 'reviewed-phase-2b',
  WINGSLAB_DRIVER_DELIVERY_API_ENABLED: '1',
  WINGSLAB_QR_CLAIM_BEARER_PROTECTION: '1',
  WINGSLAB_QR_CLAIM_MIGRATION_ENABLED: '1',
};

describe('account delivery interlock', () => {
  it('opens only for the fully declared synthetic lab', () => {
    expect(accountDeliverySecurityInterlockSatisfied(lab)).toBe(true);
  });

  it('opens Railway only for its separately declared staging opt-in', () => {
    expect(accountDeliverySecurityInterlockSatisfied({
      WINGSLAB_DRIVER_DELIVERY_RAILWAY_ENABLED: '1',
      WINGSLAB_DEPLOYMENT_TARGET: 'railway',
      WINGSLAB_PROFILE: 'railway',
      WINGSLAB_ENVIRONMENT: 'staging',
      WINGSLAB_RUNTIME_AUTHORIZED: 'railway',
    })).toBe(true);
  });

  it.each([
    ['empty environment', {}],
    ['flags without lab declaration', { ...lab, WINGSLAB_DRIVER_DELIVERY_LAB: undefined }],
    ['any non-local environment', { ...lab, WINGSLAB_ENVIRONMENT: 'production' }],
    ['host profile', { ...lab, WINGSLAB_PROFILE: 'host' }],
    ['missing runtime authorization', { ...lab, WINGSLAB_RUNTIME_AUTHORIZED: '' }],
    ['truthy but undeclared lab value', { ...lab, WINGSLAB_DRIVER_DELIVERY_LAB: 'true' }],
    ['Railway production', {
      WINGSLAB_DRIVER_DELIVERY_RAILWAY_ENABLED: '1',
      WINGSLAB_DEPLOYMENT_TARGET: 'railway',
      WINGSLAB_PROFILE: 'railway',
      WINGSLAB_ENVIRONMENT: 'production',
      WINGSLAB_RUNTIME_AUTHORIZED: 'railway',
    }],
  ])('stays closed with %s', (_name, env) => {
    expect(accountDeliverySecurityInterlockSatisfied(env as NodeJS.ProcessEnv)).toBe(false);
  });
});

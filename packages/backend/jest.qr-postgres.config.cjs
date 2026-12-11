const base = require('./jest.hermetic.config.cjs');

module.exports = {
  ...base,
  setupFilesAfterEnv: [],
  testMatch: ['<rootDir>/src/services/qr-delivery-claim.postgres.test.ts'],
};

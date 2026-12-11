const base = require('./jest.hermetic.config.cjs');

module.exports = {
  ...base,
  setupFilesAfterEnv: [],
  testMatch: ['<rootDir>/src/services/driver-account-session.postgres.test.ts'],
};

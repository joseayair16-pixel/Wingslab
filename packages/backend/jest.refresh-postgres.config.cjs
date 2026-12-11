const base = require('./jest.hermetic.config.cjs');

module.exports = {
  ...base,
  setupFilesAfterEnv: [],
  testMatch: ['<rootDir>/src/services/refresh-token.postgres.test.ts'],
};

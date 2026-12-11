const base = require('./jest.hermetic.config.cjs');

module.exports = {
  ...base,
  setupFilesAfterEnv: [],
  testMatch: ['<rootDir>/src/routes/account-session-http.postgres.test.ts'],
};

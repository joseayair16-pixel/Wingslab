const base = require('./jest.hermetic.config.cjs');

module.exports = {
  ...base,
  setupFilesAfterEnv: [],
  testMatch: ['<rootDir>/src/routes/driver-session-flow.postgres.test.ts'],
};

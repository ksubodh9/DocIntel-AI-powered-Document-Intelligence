// Live contract test against a running backend (see __tests__/backend.e2e.ts).
// Plain Node environment: no React Native mocks, so fetch is the real one.
const preset = require.resolve('babel-preset-expo', { paths: [require.resolve('expo/package.json')] });

module.exports = {
  testEnvironment: 'node',
  testMatch: ['<rootDir>/__tests__/**/*.e2e.ts'],
  transform: { '\\.[jt]sx?$': ['babel-jest', { presets: [preset] }] },
};

module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testTimeout: 15000,
  moduleNameMapper: { '^@shared/types$': '<rootDir>/../shared/types/index.ts' },
  testMatch: ['**/src/tests/**/*.test.ts'],
  clearMocks: true,
  coverageProvider: 'v8',
  coverageReporters: ['text', 'text-summary', 'lcov', 'json-summary'],
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/tests/**',
    '!src/scripts/**',
    '!src/benchmark/**',
    '!src/server.ts',
    '!src/worker.ts',
  ],
};

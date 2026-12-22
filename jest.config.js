/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: 'tests/tsconfig.json' }],
  },
  roots: ['<rootDir>/tests'],
  testMatch: ['**/*.test.ts'],
  testPathIgnorePatterns: ['/node_modules/'],
  moduleNameMapper: {
    // The native binding is built for Electron, so plain Node can't load it.
    // The database suites run on Node's built-in SQLite instead.
    '^better-sqlite3$': '<rootDir>/tests/helpers/better-sqlite3-node.ts',
    '^@core/(.*)$': '<rootDir>/src/core/$1',
    '^@transport/(.*)$': '<rootDir>/src/transport/$1',
    '^@platform/(.*)$': '<rootDir>/src/platform/$1',
    '^@/(.*)$': '<rootDir>/src/renderer-react/$1',
  },
  collectCoverageFrom: [
    'src/core/**/*.ts',
    'src/transport/**/*.ts',
    '!src/**/*.d.ts',
    '!src/**/index.ts',
  ],
  coverageDirectory: 'coverage',
  verbose: true,
};

// Jest runs the TypeScript specs (*.spec.ts under src/) through ts-jest, which type-checks them too.
/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
};

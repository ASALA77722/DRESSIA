const path = require('node:path');

/**
 * Configuration Jest de l'application mobile (plateforme iOS, une seule exécution par test).
 * Le monorepo contient deux copies de React (celle de l'espace de travail mobile et celle de la racine,
 * utilisée par react-reconciler). Metro n'en retient qu'une seule à l'exécution ; on aligne Jest sur ce comportement.
 */
const rootReact = path.dirname(require.resolve('react/package.json', { paths: [path.join(__dirname, '..', '..')] }));

module.exports = {
  preset: 'jest-expo/ios',
  testMatch: ['<rootDir>/src/**/*.test.ts', '<rootDir>/src/**/*.test.tsx'],
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
  moduleNameMapper: {
    '^react$': rootReact,
    '^react/(.*)$': `${rootReact}/$1`,
    // Alias « @/… » du tsconfig, pour tester les écrans qui l'utilisent.
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@unimodules/.*|unimodules|sentry-expo|native-base|react-native-svg|lucide-react-native)',
  ],
};

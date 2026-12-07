/* Mocks globaux pour les tests mobiles. */

// Matchers d'accessibilité de Testing Library (toBeSelected, toBeDisabled, toBeOnTheScreen…).
require('@testing-library/react-native/matchers');

// Stockage persistant : version simulée en mémoire.
jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (key) => (store.has(key) ? store.get(key) : null)),
      setItem: jest.fn(async (key, value) => {
        store.set(key, value);
      }),
      removeItem: jest.fn(async (key) => {
        store.delete(key);
      }),
      clear: jest.fn(async () => {
        store.clear();
      }),
    },
  };
});

// Icônes Lucide (ESM) : mock simple pour les tests Jest en CommonJS.
jest.mock('lucide-react-native', () => new Proxy({}, { get: () => require('react-native').View }));

// Stockage sécurisé du jeton : version simulée.
jest.mock('expo-secure-store', () => {
  const store = new Map();
  return {
    getItemAsync: jest.fn(async (key) => (store.has(key) ? store.get(key) : null)),
    setItemAsync: jest.fn(async (key, value) => {
      store.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key) => {
      store.delete(key);
    }),
  };
});

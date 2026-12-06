import { Tabs } from 'expo-router';
import { Home, Shirt, ShoppingBag, User } from 'lucide-react-native';
import { useTheme } from '@/theme/ThemeProvider';
import { FONTS } from '@/theme/tokens';

/** Quatre onglets seulement : Accueil, Dressing, Shopping, Profil. */
export default function TabsLayout() {
  const { colors } = useTheme();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          height: 66,
          paddingTop: 6,
        },
        tabBarLabelStyle: { fontFamily: FONTS.medium, fontSize: 11, marginBottom: 6 },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Accueil', tabBarIcon: ({ color, size }) => <Home color={color} size={size} /> }} />
      <Tabs.Screen name="dressing" options={{ title: 'Dressing', tabBarIcon: ({ color, size }) => <Shirt color={color} size={size} /> }} />
      <Tabs.Screen name="shopping" options={{ title: 'Shopping', tabBarIcon: ({ color, size }) => <ShoppingBag color={color} size={size} /> }} />
      <Tabs.Screen name="profil" options={{ title: 'Profil', tabBarIcon: ({ color, size }) => <User color={color} size={size} /> }} />
    </Tabs>
  );
}

import { Tabs } from 'expo-router';
import { Home, Shirt, ShoppingBag, User, WandSparkles } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme/ThemeProvider';
import { FONTS, RADIUS } from '@/theme/tokens';

/** Cinq onglets épurés : Accueil, Habiller, Dressing, Shopping, Profil, respectant les zones sûres iPhone. */
export default function TabsLayout() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const bottomPad = Math.max(insets.bottom, 10);

  const renderIcon = (Icon: typeof Home, focused: boolean, color: string) => (
    <View
      style={[
        styles.iconWrap,
        focused && { backgroundColor: colors.accentSoft, borderColor: colors.accentBorder, borderWidth: 1 },
      ]}
    >
      <Icon color={color} size={19} strokeWidth={focused ? 2.1 : 1.7} />
    </View>
  );

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.background },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          borderTopWidth: StyleSheet.hairlineWidth,
          height: 60 + bottomPad,
          paddingTop: 8,
          paddingBottom: bottomPad,
          paddingHorizontal: 8,
        },
        tabBarItemStyle: {
          maxWidth: 160,
        },
        tabBarLabelStyle: {
          fontFamily: FONTS.semibold,
          fontSize: 10.5,
          letterSpacing: 0.3,
          marginTop: 3,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: 'Accueil', tabBarIcon: ({ focused }) => renderIcon(Home, focused, focused ? colors.accent : colors.textMuted) }}
      />
      <Tabs.Screen
        name="essayer"
        options={{ title: 'Habiller', tabBarIcon: ({ focused }) => renderIcon(WandSparkles, focused, focused ? colors.accent : colors.textMuted) }}
      />
      <Tabs.Screen
        name="dressing"
        options={{ title: 'Dressing', tabBarIcon: ({ focused }) => renderIcon(Shirt, focused, focused ? colors.accent : colors.textMuted) }}
      />
      <Tabs.Screen
        name="shopping"
        options={{ title: 'Shopping', tabBarIcon: ({ focused }) => renderIcon(ShoppingBag, focused, focused ? colors.accent : colors.textMuted) }}
      />
      <Tabs.Screen
        name="profil"
        options={{ title: 'Profil', tabBarIcon: ({ focused }) => renderIcon(User, focused, focused ? colors.accent : colors.textMuted) }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  iconWrap: {
    width: 38,
    height: 28,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

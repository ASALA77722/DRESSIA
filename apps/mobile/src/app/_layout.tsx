import { InstrumentSerif_400Regular, InstrumentSerif_400Regular_Italic } from '@expo-google-fonts/instrument-serif';
import {
  Manrope_300Light,
  Manrope_400Regular,
  Manrope_500Medium,
  Manrope_600SemiBold,
  Manrope_700Bold,
} from '@expo-google-fonts/manrope';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import { Redirect, Stack, useSegments } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ToastProvider } from '@/components/toast';
import { AuthProvider, useAuth } from '@/store/auth';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';
import { FONTS } from '@/theme/tokens';

SplashScreen.preventAutoHideAsync().catch(() => undefined);

/**
 * Aiguillage : sans session, seuls les écrans de connexion sont montés (aucune requête protégée n'est envoyée) ;
 * avec session, l'écran de connexion renvoie vers l'accueil.
 */
function RootNavigator() {
  const { status } = useAuth();
  const segments = useSegments();
  const { colors, isDark } = useTheme();
  if (status === 'loading') return null;
  const inAuth = segments[0] === 'auth' || segments[0] === 'reset-password';
  if (status === 'anonymous' && !inAuth) return <Redirect href="/auth" />;
  if (status === 'authenticated' && segments[0] === 'auth') return <Redirect href="/" />;
  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.background },
          headerTintColor: colors.text,
          headerTitleStyle: { fontFamily: FONTS.semibold, fontSize: 16 },
          headerShadowVisible: false,
          headerBackTitle: 'Retour',
          animation: 'fade_from_bottom',
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="auth" options={{ headerShown: false }} />
        <Stack.Screen name="reset-password" options={{ title: 'Nouveau mot de passe' }} />
        <Stack.Screen name="tryon/index" options={{ title: 'Essayage virtuel' }} />
        <Stack.Screen name="tryon/[id]" options={{ title: 'Résultat' }} />
        <Stack.Screen name="tryon/compare" options={{ title: 'Comparer' }} />
        <Stack.Screen name="stylist" options={{ title: 'Styliste IA' }} />
        <Stack.Screen name="wardrobe/add" options={{ title: 'Ajouter une pièce' }} />
        <Stack.Screen name="wardrobe/[id]" options={{ title: 'Fiche vêtement' }} />
        <Stack.Screen name="wardrobe/outfit-new" options={{ title: 'Composer une tenue' }} />
        <Stack.Screen name="wardrobe/categories" options={{ title: 'Catégories personnalisées' }} />
        <Stack.Screen name="shopping/product" options={{ title: 'Produit' }} />
        <Stack.Screen name="profile/preferences" options={{ title: 'Préférences' }} />
        <Stack.Screen name="profile/credits" options={{ title: 'Crédits et offres' }} />
        <Stack.Screen name="profile/privacy" options={{ title: 'Confidentialité' }} />
        <Stack.Screen name="admin/index" options={{ title: 'Administration' }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false },
          mutations: { retry: 0 },
        },
      })
  );
  const [fontsLoaded] = useFonts({
    InstrumentSerif_400Regular,
    InstrumentSerif_400Regular_Italic,
    Manrope_300Light,
    Manrope_400Regular,
    Manrope_500Medium,
    Manrope_600SemiBold,
    Manrope_700Bold,
  });

  useEffect(() => {
    if (fontsLoaded) SplashScreen.hideAsync().catch(() => undefined);
  }, [fontsLoaded]);

  if (!fontsLoaded) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: '#08080B' }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider>
            <AuthProvider>
              <ToastProvider>
                <RootNavigator />
              </ToastProvider>
            </AuthProvider>
          </ThemeProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

import { buildApiUrl } from './src/config/api';
import React, { useEffect, useMemo, useState } from 'react';
import { View, ActivityIndicator, StyleSheet, Text, TouchableOpacity, Platform } from 'react-native';
import { StatusBar } from 'expo-status-bar';

import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useFonts, Pacifico_400Regular } from '@expo-google-fonts/pacifico';
import { I18nextProvider, useTranslation } from 'react-i18next';
import { RootNavigator } from './src/navigation';
import { QueueProvider } from './src/context/QueueContext';
import { ToastProvider } from './src/context/ToastContext';
import { GroceryProvider } from './src/context/GroceryContext';
import { LanguageProvider } from './src/context/LanguageContext';

// i18n 配置
import i18n from './src/i18n';

// 資料庫相關
import { initializeDatabase } from './src/db';

// 食材标准化
import { loadStandardIngredients } from './src/utils/ingredientStandardizer';

// 注意：手势识别现在使用 WebView + MediaPipe 方案
// MediaPipe 在 WebView 中运行，不需要在应用启动时加载任何库

export default function App() {
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]') ?? document.createElement('link');
    icon.rel = 'icon';
    icon.type = 'image/png';
    icon.href = '/tavola.png';
    document.head.appendChild(icon);
  }, []);

  // 載入手寫字體
  const [fontsLoaded, fontError] = useFonts({
    Pacifico_400Regular,
    'Handwritten': require('./assets/fonts/Handwritten.otf'),
  });

  // 追蹤資料庫初始化狀態
  const [isDbReady, setIsDbReady] = useState(false);

  const [attempt, retry] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setFailed(false);
    const timer = setTimeout(() => { if (active) setFailed(true); }, 20000);
    // Expo FileSystem's native SQLite path does not exist in a browser.
    const ready = Platform.OS === 'web'
      ? fetch(buildApiUrl('/api/guest-session'), {credentials:'same-origin',cache:'no-store'})
          .then(response => {if(!response.ok) throw new Error('Kitchen session unavailable');})
      : initializeDatabase();
    ready.then(() => {
      if (!active) return;
      setIsDbReady(true);
      setFailed(false);
      void loadStandardIngredients().catch(() => undefined);
    }).catch(() => { if (active) setFailed(true); }).finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); };
  }, [attempt]);

  if (failed) return (
    <I18nextProvider i18n={i18n}>
      <View style={styles.loadingContainer}>
        <Text style={styles.errorText}>{i18n.t('kitchenUnavailable')}</Text>
        <TouchableOpacity
          accessibilityRole="button"
          style={styles.retryButton}
          onPress={() => retry(n => n + 1)}
        >
          <Text style={styles.retryButtonText}>{i18n.t('tryAgain')}</Text>
        </TouchableOpacity>
      </View>
    </I18nextProvider>
  );

  // 如果資料庫或字體還沒好，顯示載入畫面
  if (!isDbReady || (!fontsLoaded && !fontError)) {
    return (
      <I18nextProvider i18n={i18n}>
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color="#007AFF" />
          <Text style={{ marginTop: 10 }}>{i18n.t('initializingDatabase')}</Text>
        </View>
      </I18nextProvider>
    );
  }

  // 資料庫準備好後，渲染主導航
  return (
    <I18nextProvider i18n={i18n}>
      <LanguageProvider>
        <GestureHandlerRootView style={{ flex: 1 }}>
          <SafeAreaProvider>
            <ToastProvider>
              <QueueProvider>
                <GroceryProvider>
                  <RootNavigator />
                </GroceryProvider>
              </QueueProvider>
            </ToastProvider>
            <StatusBar style="auto" />
          </SafeAreaProvider>
        </GestureHandlerRootView>
      </LanguageProvider>
    </I18nextProvider>
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'white',
    paddingHorizontal: 24,
    gap: 16,
  },
  errorText: {
    fontSize: 16,
    lineHeight: 23,
    color: '#1c1c1e',
    textAlign: 'center',
  },
  retryButton: {
    minHeight: 44,
    minWidth: 140,
    paddingHorizontal: 24,
    borderRadius: 22,
    backgroundColor: '#007A55',
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryButtonText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '600',
  },
});

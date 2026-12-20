import {useDesktop} from '../components/KitchenDesktop';
import React, { useEffect, useState } from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { View, ActivityIndicator, Text } from 'react-native';
import { RecipeListScreen } from '../screens/RecipeListScreen';
import { RecipeDetailScreen } from '../screens/RecipeDetailScreen';
import { AdminRecipeDetailScreen } from '../screens/AdminRecipeDetailScreen';
import { AdminRecipeEditScreen } from '../screens/AdminRecipeEditScreen';
import { StepPlaybackScreen } from '../screens/StepPlaybackScreen';
import { PlanScreen } from '../screens/PlanScreen';
import { AIScreen } from '../screens/AIScreen';
import { AIModalScreen } from '../screens/AIModalScreen';
import { GroceryScreen } from '../screens/GroceryScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { GoogleLoginScreen } from '../screens/GoogleLoginScreen';
import { UserRegistrationScreen } from '../screens/UserRegistrationScreen';
import { PictureIdentifyScreen } from '../screens/PictureIdentifyScreen';
import { GenerateRecipeScreen } from '../screens/GenerateRecipeScreen';
import { UrlImportScreen } from '../screens/UrlImportScreen';
import { DatabaseViewScreen } from '../screens/DatabaseViewScreen';
import { RecipeDatabaseInspector } from '../screens/RecipeDatabaseInspector';
import { ReceiptsIdentifyScreen } from '../screens/receipts_Identify';
import { RecipeRecognitionScreen } from '../screens/RecipeRecognitionScreen';
import { UserProfileScreen } from '../screens/UserProfileScreen';
import { UserProfileEditScreen } from '../screens/UserProfileEditScreen';
import AdminRecipeRecommendationsScreen from '../screens/AdminRecipeRecommendationsScreen';
import { VoiceInputTestScreen } from '../screens/VoiceInputTestScreen';
import { SectionDetailScreen } from '../screens/SectionDetailScreen';
import { FavoritesScreen } from '../screens/FavoritesScreen';
import { BrowsingHistoryScreen } from '../screens/BrowsingHistoryScreen';
import { MonthlyStatsScreen } from '../screens/MonthlyStatsScreen';
import { DietaryPreferencesScreen } from '../screens/DietaryPreferencesScreen';
import { UserRecipeImportScreen } from '../screens/UserRecipeImportScreen';
import { BlurTabBar } from './BlurTabBar';
import type { RootTabParamList, RootStackParamList } from '../types';
import {
  getAuthTokenAsync,
  getUserId,
  hasDemoSession,
  restoreSession,
  setNeedsDiscoverRefreshOnDailyFirstLogin,
} from '../services/session';

const Tab = createBottomTabNavigator<RootTabParamList>();
const RootStack = createNativeStackNavigator<RootStackParamList>();

function AuthLandingScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { t } = useTranslation();
  const [isChecking, setIsChecking] = useState(true);

  useEffect(() => {
    let cancelled = false;
      (async () => {
        await restoreSession();
        try {
          const token = await getAuthTokenAsync();
          const demo = !token && (await hasDemoSession());
        if (cancelled) return;
        if (token || demo) {
          await setNeedsDiscoverRefreshOnDailyFirstLogin(getUserId());
          navigation.reset({ index: 0, routes: [{ name: 'MainTabs' }] });
        } else {
          navigation.reset({ index: 0, routes: [{ name: 'GoogleLogin' }] });
        }
      } finally {
        if (!cancelled) {
          setIsChecking(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [navigation]);

  if (isChecking) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 10 }}>
        <ActivityIndicator size="large" color="#007A55" />
        <Text accessibilityLiveRegion="polite" style={{ color: '#1c1c1e' }}>{t('checkingSession')}</Text>
      </View>
    );
  }

  return null;
}

function MainTabs() {
  const desktop = useDesktop();
  return (
    <Tab.Navigator

      tabBar={(props) => <BlurTabBar {...props} />}
      screenOptions={{
        tabBarPosition: desktop ? 'top' : 'bottom',
        headerShown: false,
      }}
    >
      <Tab.Screen name="Discover" component={RecipeListScreen} />
      <Tab.Screen name="Planner" component={PlanScreen} />
      <Tab.Screen name="AI" component={AIScreen} />
      <Tab.Screen name="Groceries" component={GroceryScreen} />
      <Tab.Screen name="Profile" component={UserProfileScreen} />
    </Tab.Navigator>
  );
}

function renderAppScreens() {
  return (
    <>
      <RootStack.Screen name="AuthLanding" component={AuthLandingScreen} options={{ headerShown: false }} />
      <RootStack.Screen name="MainTabs" component={MainTabs} />
      <RootStack.Screen name="RecipeDetail" component={RecipeDetailScreen} />
      <RootStack.Screen name="AdminRecipeDetail" component={AdminRecipeDetailScreen} />
      <RootStack.Screen name="AdminRecipeEdit" component={AdminRecipeEditScreen} />
      <RootStack.Screen name="SectionDetail" component={SectionDetailScreen} />
      <RootStack.Screen
        name="AIRecipeDetail"
        component={RecipeDetailScreen}
        options={{
          presentation: 'fullScreenModal',
        }}
      />
      <RootStack.Screen
        name="StepPlayback"
        component={StepPlaybackScreen}
        options={{
          presentation: 'fullScreenModal',
        }}
      />
      <RootStack.Screen
        name="AIModal"
        component={AIModalScreen}
        options={{
          presentation: 'fullScreenModal',
        }}
      />
      <RootStack.Screen name="GoogleLogin" component={GoogleLoginScreen} />
      <RootStack.Screen name="Settings" component={SettingsScreen} />
      <RootStack.Screen name="UserProfile" component={UserProfileScreen} />
      <RootStack.Screen name="UserProfileEdit" component={UserProfileEditScreen} />
      <RootStack.Screen name="UserRegistration" component={UserRegistrationScreen} />
      <RootStack.Screen name="PictureIdentify" component={PictureIdentifyScreen} />
      <RootStack.Screen name="GenerateRecipe" component={GenerateRecipeScreen} />
      <RootStack.Screen name="UrlImport" component={UrlImportScreen} />
      <RootStack.Screen name="DatabaseView" component={DatabaseViewScreen} />
      <RootStack.Screen name="RecipeDatabaseInspector" component={RecipeDatabaseInspector} />
      <RootStack.Screen name="RecipeRecognition" component={RecipeRecognitionScreen} />
      <RootStack.Screen name="ReceiptsIdentify" component={ReceiptsIdentifyScreen} />
      <RootStack.Screen
        name="VoiceInputTest"
        component={VoiceInputTestScreen}
        options={{ headerShown: true, title: 'Voice input test' }}
      />
      <RootStack.Screen name="Favorites" component={FavoritesScreen} />
      <RootStack.Screen name="BrowsingHistory" component={BrowsingHistoryScreen} />
      <RootStack.Screen name="MonthlyStats" component={MonthlyStatsScreen} />
      <RootStack.Screen name="DietaryPreferences" component={DietaryPreferencesScreen} />
      <RootStack.Screen name="UserRecipeImport" component={UserRecipeImportScreen} />
      <RootStack.Screen name="AdminRecipeRecommendations" component={AdminRecipeRecommendationsScreen} />
    </>
  );
}

export function RootNavigator() {
  return (
    <NavigationContainer documentTitle={{formatter: () => 'Tavöla'}}>
      <RootStack.Navigator
        initialRouteName="AuthLanding"
        screenOptions={{
          headerShown: false,
        }}
      >
        {renderAppScreens()}
      </RootStack.Navigator>
    </NavigationContainer>
  );
}

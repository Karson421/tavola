import * as ImagePicker from 'expo-image-picker';
import {Action, desk, useCopy} from '../components/KitchenDesktop';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  View,
  Text,
  ScrollView,
  FlatList,
  Image,
  TouchableOpacity,
  StyleSheet,
  useWindowDimensions,
  Platform,
  ActivityIndicator,
  RefreshControl,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { LinearGradient } from 'expo-linear-gradient';
import { SymbolView } from 'expo-symbols';
import { CaretRight } from 'phosphor-react-native';
import { useTranslation } from 'react-i18next';
import { Colors, Spacing, BorderRadius, Typography } from '../constants';
import { BlurScreenWrapper, useBlurHeaderHeight } from '../components/BlurScreenWrapper';
import { getQuickRecipes } from '../services/api/quickRecipesApi';
import { getRecommendations } from '../services/api/recommendationsApi';
import { getPopularRecipes } from '../services/api/popularRecipesApi';
import { getRecentlyViewedRecipes } from '../services/api/recentlyViewedRecipesApi';
import { getRecentlyCookedRecipes } from '../services/api/recentlyCookedRecipesApi';
import { getRecipesDataVersion } from '../services/api/recipeDataVersionApi';
import { getImportedRecipes, getImportedRecipeAsRecipe, convertImportedRecipeToRecipe } from '../services/api/recipeApi';
import {
  getRecentlyViewedLocal,
  getRecentlyCookedLocal,
  setRecentlyViewedLocal,
  setRecentlyCookedLocal,
  RECENTLY_VIEWED_STORAGE_KEY,
  RECENTLY_COOKED_STORAGE_KEY,
} from '../services/localRecentRecipes';
import {
  consumeNeedsDiscoverRefresh,
  getAuthTokenAsync,
  DEFAULT_USER_ID,
  getUserId,
} from '../services/session';
import { hasPendingRecentRecipeQueue, syncRecentRecipeQueue, RECENT_RECIPE_QUEUE_KEY } from '../services/recentRecipeSync';
import { subscribeRecentRecipes } from '../utils/recentRecipesEvents';
import { useBlurTabBarHeight } from '../navigation/BlurTabBar';
import type { Recipe, RootStackParamList } from '../types';
import { getEditorRecommendation } from '../services/api/editorRecommendationsApi';
import { featuredRecipe, devModeSections } from '../data/homePageData';
import { DEV_MODE } from '../config/devMode';
import { RecipeImage } from '../components/RecipeImage';
import { ImageDropZone, type DroppedImageFile, type ImageDropErrorCode } from '../components/ImageDropZone';
import { formatCalories, formatRecipeTime } from '../utils/recipeDisplay';

let savedDesktopHomeScroll = 0;

const ASPECT_RATIO = 1.4;

// Featured card: full width with 1.5:1 ratio



// Regular cards: vertical with 1.4:1 ratio
const CARD_WIDTH = 160;
const QUICK_RECIPES_CACHE_KEY = 'quickRecipesCache';
const QUICK_RECIPES_CACHE_DATE_KEY = 'quickRecipesCacheDate';
const QUICK_RECIPES_FETCH_LIMIT = 40;
const QUICK_RECIPES_DISPLAY_LIMIT = 20;
const FOR_YOU_RECIPES_CACHE_KEY = 'forYouRecipesCacheV2';
const FOR_YOU_RECIPES_CACHE_DATE_KEY = 'forYouRecipesCacheDateV2';
const FOR_YOU_RECIPES_FETCH_LIMIT = 40;
const FOR_YOU_RECIPES_DISPLAY_LIMIT = 20;
const POPULAR_RECIPES_CACHE_KEY = 'popularRecipesCache';
const POPULAR_RECIPES_CACHE_DATE_KEY = 'popularRecipesCacheDate';
const POPULAR_RECIPES_LIMIT = 20;
const IMPORTED_RECIPES_DISPLAY_LIMIT = 20;
const EDITOR_PICK_CACHE_KEY = 'editorPickCacheV1';
const EDITOR_PICK_CACHE_DATE_KEY = 'editorPickCacheDateV1';
const EDITOR_PICK_CACHE_VERSION_KEY = 'editorPickCacheVersionV1';
const EDITOR_PICK_CACHE_VERSION = 'v1';
const EDITOR_PICK_USER_KEY = 'editorPickUserKeyV1';
const RECENTLY_VIEWED_LIMIT = 20;
const RECENTLY_COOKED_LIMIT = 20;
const DISCOVER_CACHE_VERSION_KEY = 'discoverRecipesCacheVersion';
const DISCOVER_CACHE_VERSION = 'v1';
const DISCOVER_DATA_VERSION_KEY = 'discoverRecipesDataVersion';
const DISCOVER_USER_KEY = 'discoverRecipesUserKey';
const DISCOVER_LOCALE_KEY = 'discoverRecipesLocale';
const DISCOVER_FOCUS_THROTTLE_MS = 30_000;
const DISCOVER_RECENT_FOCUS_THROTTLE_MS = 2_000;

function getTodayKey(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

function parseCachedRecipes(raw: string): Recipe[] {
  try {
    const parsed = JSON.parse(raw) as Recipe[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function mergeRecentRecipe(list: Recipe[], recipe: Recipe, limit: number): Recipe[] {
  const filtered = list.filter((item) => item.id !== recipe.id);
  return [recipe, ...filtered].slice(0, limit);
}

function normalizeLocale(locale: string | undefined): string {
  const normalized = (locale || '').toLowerCase();
  return normalized.startsWith('zh') ? 'zh' : 'en';
}
const CARD_HEIGHT = CARD_WIDTH * ASPECT_RATIO;

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

interface FeaturedCardProps {
  recipe: Recipe;
  onPress: () => void;
}

function FeaturedCard({ recipe, onPress }: FeaturedCardProps) {
  const copy = useCopy();
  const featuredImageSource = recipe.localImage || (recipe.image ? { uri: recipe.image } : null);

  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={`${copy("Editor's Pick", '编辑精选')}: ${recipe.title}`}
      style={styles.featuredCard}
      onPress={onPress}
      activeOpacity={0.9}
    >
      <RecipeImage source={featuredImageSource} style={styles.featuredImage} placeholderStyle={styles.featuredImage} />
      <LinearGradient
        colors={['transparent', 'rgba(0,0,0,0.7)']}
        style={styles.cardGradient}
      />
      <View style={styles.featuredOverlay}>
        <Text style={styles.featuredLabel}>{copy("Editor's Pick", '编辑精选')}</Text>
        <Text style={styles.featuredTitle} numberOfLines={2}>{recipe.title}</Text>
      </View>
      <View style={styles.featuredInnerBorder} pointerEvents="none" />
    </TouchableOpacity>
  );
}

interface RecipeCardProps {
  recipe: Recipe;
  onPress: () => void;
}

function formatTime(minutes: number): string {
  if (minutes >= 1440) return `${Math.floor(minutes / 1440)}d`;
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h${minutes > 120 ? '+' : ''}`;
  return `${minutes}m`;
}

function RecipeCard({ recipe, onPress }: RecipeCardProps) {
  const totalTime = (recipe.prepTime || 0) + (recipe.cookTime || 0);
  const cardImageSource = recipe.localImage || (recipe.image ? { uri: recipe.image } : null);

  return (
    <TouchableOpacity
      style={styles.card}
      onPress={onPress}
      activeOpacity={0.9}
      accessibilityRole="button"
      accessibilityLabel={recipe.title}
    >
      <RecipeImage source={cardImageSource} style={styles.cardImage} placeholderStyle={styles.cardImage} />
      <LinearGradient
        colors={['transparent', 'rgba(0,0,0,0.7)']}
        style={styles.cardGradient}
      />
      <View style={styles.cardContent}>
        <Text style={styles.cardTitle} numberOfLines={2}>
          {recipe.title}
        </Text>
        <View style={styles.difficultyRow}>
          <View style={styles.difficultyContainer}>
            {[1, 2, 3, 4, 5].map((level) => (
              <View
                key={level}
                style={[
                  styles.difficultyCapsule,
                  level <= recipe.difficulty && styles.difficultyCapsuleActive,
                ]}
              />
            ))}
          </View>
          <Text style={styles.timeText}>{formatTime(totalTime)}</Text>
        </View>
      </View>
      <View style={styles.cardInnerBorder} pointerEvents="none" />
    </TouchableOpacity>
  );
}

interface HorizontalSectionProps {
  title: string;
  data: Recipe[];
  onRecipePress: (recipe: Recipe) => void;
  onSectionPress?: (title: string) => void;
}

function HorizontalSection({ title, data, onRecipePress, onSectionPress }: HorizontalSectionProps) {
  return (
    <View style={styles.section}>
      <TouchableOpacity
        style={styles.sectionHeader}
        onPress={() => onSectionPress?.(title)}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={title}
      >
        <Text style={styles.sectionTitle}>{title}</Text>
        {Platform.OS === 'ios' ? (
          <SymbolView name={'chevron.right' as any} size={12} tintColor={Colors.textSecondary} />
        ) : (
          <CaretRight size={14} color={Colors.textSecondary} weight="bold" />
        )}
      </TouchableOpacity>
      <FlatList
        horizontal
        data={data}
        keyExtractor={(item) => `${title}-${item.id}`}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.horizontalList}
        snapToInterval={CARD_WIDTH + Spacing.sm}
        decelerationRate="fast"
        renderItem={({ item }) => (
          <RecipeCard recipe={item} onPress={() => onRecipePress(item)} />
        )}
      />
    </View>
  );
}

export function RecipeListScreen() {
  const navigation = useNavigation<NavigationProp>();
  const headerHeight = useBlurHeaderHeight();
  const tabBarHeight = useBlurTabBarHeight();
  const { t, i18n } = useTranslation();
  const [isBottomRefreshing, setIsBottomRefreshing] = useState(false);
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  const bottomRefreshInFlightRef = React.useRef(false);
  const lastBottomRefreshAtRef = React.useRef(0);
  const lastScrollYRef = React.useRef(0);
  const focusInFlightRef = React.useRef(false);
  const lastFocusHandledAtRef = React.useRef(0);
  const lastRecentHandledAtRef = React.useRef(0);
  const lastImportedHandledAtRef = React.useRef(0);
  const initialEditorPickLoadStartedRef = React.useRef(false);
  const initialForYouLoadStartedRef = React.useRef(false);
  const initialQuickLoadStartedRef = React.useRef(false);
  const initialPopularLoadStartedRef = React.useRef(false);
  const initialRecentlyViewedLoadStartedRef = React.useRef(false);
  const initialRecentlyCookedLoadStartedRef = React.useRef(false);
  const initialImportedLoadStartedRef = React.useRef(false);
  const [forYouRecipes, setForYouRecipes] = useState<Recipe[]>([]);
  const [forYouLoaded, setForYouLoaded] = useState(false);
  const [quickRecipes, setQuickRecipes] = useState<Recipe[]>([]);
  const [quickLoaded, setQuickLoaded] = useState(false);
  const [popularRecipes, setPopularRecipes] = useState<Recipe[]>([]);
  const [popularLoaded, setPopularLoaded] = useState(false);
  const [recentlyViewedRecipes, setRecentlyViewedRecipes] = useState<Recipe[]>([]);
  const [recentlyViewedLoaded, setRecentlyViewedLoaded] = useState(false);
  const [recentlyCookedRecipes, setRecentlyCookedRecipes] = useState<Recipe[]>([]);
  const [recentlyCookedLoaded, setRecentlyCookedLoaded] = useState(false);
  const [importedRecipes, setImportedRecipes] = useState<Recipe[]>([]);
  const [importedLoaded, setImportedLoaded] = useState(false);
  const [cacheReady, setCacheReady] = useState(false);
  const [recommendedPick, setEditorPick] = useState<Recipe | null>(null);
  const editorPick = recommendedPick ?? (Platform.OS === "web" ? featuredRecipe as Recipe : null);
  const lastLanguageRef = React.useRef(i18n.language);

  const prefetchImages = useCallback((recipes: Recipe[]) => {
    recipes.forEach((recipe) => {
      if (recipe.image) {
        Image.prefetch(recipe.image).catch(() => {});
      }
    });
  }, []);

  const getBackendTokenForRequest = useCallback(async (): Promise<string | undefined> => {
    return getAuthTokenAsync();
  }, []);

  const refreshEditorPick = useCallback(async () => {
    // In DEV_MODE, use the hardcoded featured recipe
    if (DEV_MODE) {
      setEditorPick(featuredRecipe as Recipe);
      return;
    }

    try {
      const recipe = await getEditorRecommendation();
      if (recipe) {
        setEditorPick(recipe);
        await AsyncStorage.multiSet([
          [EDITOR_PICK_CACHE_KEY, JSON.stringify(recipe)],
          [EDITOR_PICK_CACHE_DATE_KEY, getTodayKey()],
        ]);
      } else {
        setEditorPick(null);
        await AsyncStorage.multiRemove([
          EDITOR_PICK_CACHE_KEY,
          EDITOR_PICK_CACHE_DATE_KEY,
        ]);
      }
    } catch (error) {
      console.warn('Failed to fetch editor recommendation', error);
      setEditorPick(null);
    }
  }, []);

  const refreshForYouRecipes = useCallback(async (excludeIds: string[] = []): Promise<Recipe[]> => {
    try {
      const token = await getBackendTokenForRequest();
      const recipes = await getRecommendations({
        limit: FOR_YOU_RECIPES_FETCH_LIMIT,
        excludeIds,
        token,
      });
      setForYouRecipes(recipes);
      prefetchImages(recipes);
      await AsyncStorage.multiSet([
        [FOR_YOU_RECIPES_CACHE_KEY, JSON.stringify(recipes)],
        [FOR_YOU_RECIPES_CACHE_DATE_KEY, getTodayKey()],
      ]);
      setForYouLoaded(true);
      return recipes;
    } catch (error) {
      console.warn('Failed to fetch for you recipes', error);
    }
    return [];
  }, [getBackendTokenForRequest, prefetchImages]);

  const refreshQuickRecipes = useCallback(async (excludeIds: string[] = []): Promise<Recipe[]> => {
    try {
      const token = await getBackendTokenForRequest();
      const recipes = await getQuickRecipes({
        limit: QUICK_RECIPES_FETCH_LIMIT,
        excludeIds,
        token,
      });
      const excludeSet = new Set(excludeIds);
      const filteredRecipes = excludeSet.size > 0
        ? recipes.filter((recipe) => !excludeSet.has(recipe.id))
        : recipes;
      setQuickRecipes(filteredRecipes);
      prefetchImages(filteredRecipes);
      await AsyncStorage.multiSet([
        [QUICK_RECIPES_CACHE_KEY, JSON.stringify(filteredRecipes)],
        [QUICK_RECIPES_CACHE_DATE_KEY, getTodayKey()],
      ]);
      setQuickLoaded(true);
      return filteredRecipes;
    } catch (error) {
      console.warn('Failed to fetch quick recipes', error);
    }
    return [];
  }, [getBackendTokenForRequest, prefetchImages]);

  const refreshPopularRecipes = useCallback(async (excludeIds: string[] = []): Promise<Recipe[]> => {
    try {
      const token = await getBackendTokenForRequest();
      const recipes = await getPopularRecipes({
        limit: POPULAR_RECIPES_LIMIT,
        excludeIds,
        token,
      });
      const excludeSet = new Set(excludeIds);
      const filteredRecipes = excludeSet.size > 0
        ? recipes.filter((recipe) => !excludeSet.has(recipe.id))
        : recipes;
      setPopularRecipes(filteredRecipes);
      prefetchImages(filteredRecipes);
      await AsyncStorage.multiSet([
        [POPULAR_RECIPES_CACHE_KEY, JSON.stringify(filteredRecipes)],
        [POPULAR_RECIPES_CACHE_DATE_KEY, getTodayKey()],
      ]);
      setPopularLoaded(true);
      return filteredRecipes;
    } catch (error) {
      console.warn('Failed to fetch popular recipes', error);
    }
    return [];
  }, [getBackendTokenForRequest, prefetchImages]);

  const refreshDiscoverData = useCallback(async () => {
    await refreshEditorPick();
    const forYou = await refreshForYouRecipes([]);
    const forYouIds = forYou
      .slice(0, FOR_YOU_RECIPES_DISPLAY_LIMIT)
      .map((recipe) => recipe.id);
    const quick = await refreshQuickRecipes(forYouIds);
    const quickIds = quick
      .slice(0, QUICK_RECIPES_DISPLAY_LIMIT)
      .map((recipe) => recipe.id);
    const excludeForPopular = [...forYouIds, ...quickIds];
    await refreshPopularRecipes(excludeForPopular);
  }, [refreshEditorPick, refreshForYouRecipes, refreshQuickRecipes, refreshPopularRecipes]);

  const refreshDiscoverRecommendations = useCallback(async (options?: { showTopOverlay?: boolean }) => {
    if (bottomRefreshInFlightRef.current) return;
    const now = Date.now();
    if (now - lastBottomRefreshAtRef.current < 2000) return;

    bottomRefreshInFlightRef.current = true;
    const showTopOverlay = options?.showTopOverlay !== false;
    if (showTopOverlay) {
      setIsBottomRefreshing(true);
    } else {
      setIsPullRefreshing(true);
    }
    try {
      await refreshEditorPick();

      const currentForYouIds = (forYouRecipes ?? [])
        .slice(0, FOR_YOU_RECIPES_DISPLAY_LIMIT)
        .map((recipe) => recipe.id);
      const currentQuickIds = (quickRecipes ?? [])
        .slice(0, QUICK_RECIPES_DISPLAY_LIMIT)
        .map((recipe) => recipe.id);

      // Exclude currently shown recipes to guarantee “new batch” behavior
      const forYou = await refreshForYouRecipes(currentForYouIds);
      const forYouIds = forYou
        .slice(0, FOR_YOU_RECIPES_DISPLAY_LIMIT)
        .map((recipe) => recipe.id);

      const quickExclude = Array.from(new Set([...forYouIds, ...currentQuickIds]));
      const nextQuick = await refreshQuickRecipes(quickExclude);

      const quickIds = nextQuick
        .slice(0, QUICK_RECIPES_DISPLAY_LIMIT)
        .map((recipe) => recipe.id);
      const excludeForPopular = Array.from(new Set([...forYouIds, ...quickIds]));
      await refreshPopularRecipes(excludeForPopular);

      lastBottomRefreshAtRef.current = Date.now();
    } finally {
      setIsBottomRefreshing(false);
      setIsPullRefreshing(false);
      bottomRefreshInFlightRef.current = false;
    }
  }, [refreshEditorPick, refreshForYouRecipes, refreshQuickRecipes, refreshPopularRecipes, forYouRecipes, quickRecipes]);

  const handleDiscoverScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    // Keep tracking scroll direction (used by other logic / future tweaks),
    // but do NOT auto-refresh when reaching the bottom.
    const currentY = event.nativeEvent.contentOffset.y;
    lastScrollYRef.current = currentY;
  }, []);

  const refreshRecentlyViewedRecipes = useCallback(async () => {
    let localRecipes: Recipe[] = [];
    try {
      localRecipes = await getRecentlyViewedLocal();
      if (localRecipes.length > 0) {
        setRecentlyViewedRecipes(localRecipes.slice(0, RECENTLY_VIEWED_LIMIT));
      }
    } catch (error) {
      console.warn('Failed to read local recently viewed recipes', error);
    }

    try {
      const token = await getBackendTokenForRequest();
      const recipes = await getRecentlyViewedRecipes({ limit: RECENTLY_VIEWED_LIMIT, token });
      const hasPending = await hasPendingRecentRecipeQueue('viewed');

      if (!hasPending && recipes.length === 0) {
        setRecentlyViewedRecipes([]);
        await setRecentlyViewedLocal([]);
        return;
      }

      // If there are local pending events (offline / token missing), keep local items visible
      // and supplement with backend results. Otherwise, backend is the source of truth.
      const merged = hasPending ? [...localRecipes] : [];
      for (const recipe of recipes) {
        if (merged.some((item) => item.id === recipe.id)) continue;
        merged.push(recipe);
      }

      const limitedRecipes = merged.slice(0, RECENTLY_VIEWED_LIMIT);
      setRecentlyViewedRecipes(limitedRecipes);
      prefetchImages(limitedRecipes);
      await setRecentlyViewedLocal(limitedRecipes);
    } catch (error) {
      console.warn('Failed to fetch recently viewed recipes', error);
    } finally {
      setRecentlyViewedLoaded(true);
    }
  }, [getBackendTokenForRequest, prefetchImages]);

  const refreshRecentlyCookedRecipes = useCallback(async () => {
    let localRecipes: Recipe[] = [];
    try {
      localRecipes = await getRecentlyCookedLocal();
      if (localRecipes.length > 0) {
        setRecentlyCookedRecipes(localRecipes.slice(0, RECENTLY_COOKED_LIMIT));
      }
    } catch (error) {
      console.warn('Failed to read local recently cooked recipes', error);
    }

    try {
      const token = await getBackendTokenForRequest();
      const recipes = await getRecentlyCookedRecipes({ limit: RECENTLY_COOKED_LIMIT, token });
      const hasPending = await hasPendingRecentRecipeQueue('cooked');

      if (!hasPending && recipes.length === 0) {
        setRecentlyCookedRecipes([]);
        await setRecentlyCookedLocal([]);
        return;
      }

      const merged = hasPending ? [...localRecipes] : [];
      for (const recipe of recipes) {
        if (merged.some((item) => item.id === recipe.id)) continue;
        merged.push(recipe);
      }

      const limitedRecipes = merged.slice(0, RECENTLY_COOKED_LIMIT);
      setRecentlyCookedRecipes(limitedRecipes);
      prefetchImages(limitedRecipes);
      await setRecentlyCookedLocal(limitedRecipes);
    } catch (error) {
      console.warn('Failed to fetch recently cooked recipes', error);
    } finally {
      setRecentlyCookedLoaded(true);
    }
  }, [getBackendTokenForRequest, prefetchImages]);

  // Language change effect - must be after all refresh function declarations
  useEffect(() => {
    if (!cacheReady) return;
    if (lastLanguageRef.current === i18n.language) return;
    lastLanguageRef.current = i18n.language;

    const refreshForLocale = async () => {
      setForYouRecipes([]);
      setQuickRecipes([]);
      setPopularRecipes([]);
      setRecentlyViewedRecipes([]);
      setRecentlyCookedRecipes([]);
      setEditorPick(null);
      setForYouLoaded(false);
      setQuickLoaded(false);
      setPopularLoaded(false);
      setRecentlyViewedLoaded(false);
      setRecentlyCookedLoaded(false);

      initialEditorPickLoadStartedRef.current = false;
      initialForYouLoadStartedRef.current = false;
      initialQuickLoadStartedRef.current = false;
      initialPopularLoadStartedRef.current = false;
      initialRecentlyViewedLoadStartedRef.current = false;
      initialRecentlyCookedLoadStartedRef.current = false;

      setCacheReady(false);
      await AsyncStorage.multiRemove([
        FOR_YOU_RECIPES_CACHE_KEY,
        FOR_YOU_RECIPES_CACHE_DATE_KEY,
        QUICK_RECIPES_CACHE_KEY,
        QUICK_RECIPES_CACHE_DATE_KEY,
        POPULAR_RECIPES_CACHE_KEY,
        POPULAR_RECIPES_CACHE_DATE_KEY,
        RECENTLY_VIEWED_STORAGE_KEY,
        RECENTLY_COOKED_STORAGE_KEY,
        RECENT_RECIPE_QUEUE_KEY,
        EDITOR_PICK_CACHE_KEY,
        EDITOR_PICK_CACHE_DATE_KEY,
        EDITOR_PICK_CACHE_VERSION_KEY,
        EDITOR_PICK_USER_KEY,
      ]);
      setCacheReady(true);

      await Promise.all([
        refreshEditorPick(),
        refreshForYouRecipes(),
        refreshQuickRecipes(),
        refreshPopularRecipes(),
        refreshRecentlyViewedRecipes(),
        refreshRecentlyCookedRecipes(),
      ]);
    };

    refreshForLocale().catch((error) => {
      console.warn('Failed to refresh recipes after language change', error);
      setCacheReady(true);
    });
  }, [
    cacheReady,
    i18n.language,
    refreshEditorPick,
    refreshForYouRecipes,
    refreshQuickRecipes,
    refreshPopularRecipes,
    refreshRecentlyViewedRecipes,
    refreshRecentlyCookedRecipes,
  ]);

  const refreshImportedRecipes = useCallback(async () => {
    try {
      const imported = await getImportedRecipes();
      const mapped = imported.map(convertImportedRecipeToRecipe);
      setImportedRecipes(mapped);
      prefetchImages(mapped);
    } catch (error) {
      console.warn('Failed to fetch imported recipes', error);
      setImportedRecipes([]);
    } finally {
      setImportedLoaded(true);
    }
  }, [prefetchImages]);

  const focusCallbacksRef = React.useRef({
    refreshRecentlyViewedRecipes,
    refreshRecentlyCookedRecipes,
    refreshDiscoverData,
    refreshImportedRecipes,
    getBackendTokenForRequest,
  });

  useEffect(() => {
    focusCallbacksRef.current = {
      refreshRecentlyViewedRecipes,
      refreshRecentlyCookedRecipes,
      refreshDiscoverData,
      refreshImportedRecipes,
      getBackendTokenForRequest,
    };
  }, [
    refreshRecentlyViewedRecipes,
    refreshRecentlyCookedRecipes,
    refreshDiscoverData,
    refreshImportedRecipes,
    getBackendTokenForRequest,
  ]);

  useEffect(() => {
    if (!cacheReady) return;

    const refreshOnLanguageChange = async () => {
      setForYouRecipes([]);
      setQuickRecipes([]);
      setPopularRecipes([]);
      setRecentlyViewedRecipes([]);
      setRecentlyCookedRecipes([]);
      setEditorPick(null);

      setForYouLoaded(false);
      setQuickLoaded(false);
      setPopularLoaded(false);
      setRecentlyViewedLoaded(false);
      setRecentlyCookedLoaded(false);

      await AsyncStorage.multiRemove([
        FOR_YOU_RECIPES_CACHE_KEY,
        FOR_YOU_RECIPES_CACHE_DATE_KEY,
        QUICK_RECIPES_CACHE_KEY,
        QUICK_RECIPES_CACHE_DATE_KEY,
        POPULAR_RECIPES_CACHE_KEY,
        POPULAR_RECIPES_CACHE_DATE_KEY,
        RECENTLY_VIEWED_STORAGE_KEY,
        RECENTLY_COOKED_STORAGE_KEY,
        RECENT_RECIPE_QUEUE_KEY,
        EDITOR_PICK_CACHE_KEY,
        EDITOR_PICK_CACHE_DATE_KEY,
        EDITOR_PICK_CACHE_VERSION_KEY,
        EDITOR_PICK_USER_KEY,
      ]);

      await refreshDiscoverData();
      await refreshRecentlyViewedRecipes();
      await refreshRecentlyCookedRecipes();
    };

    refreshOnLanguageChange();
  }, [
    i18n.language,
    cacheReady,
    refreshDiscoverData,
    refreshRecentlyViewedRecipes,
    refreshRecentlyCookedRecipes,
  ]);

  const loadForYouRecipes = useCallback(async () => {
    let usedCache = false;
    try {
      const entries = await AsyncStorage.multiGet([
        FOR_YOU_RECIPES_CACHE_DATE_KEY,
        FOR_YOU_RECIPES_CACHE_KEY,
      ]);
      const cachedDate = entries[0][1];
      const cachedRecipes = entries[1][1];
      const todayKey = getTodayKey();

      if (cachedDate === todayKey && cachedRecipes) {
        const parsed = parseCachedRecipes(cachedRecipes);
        if (parsed.length >= FOR_YOU_RECIPES_FETCH_LIMIT) {
          setForYouRecipes(parsed);
          setForYouLoaded(true);
          prefetchImages(parsed);
          usedCache = true;
        }
      }
    } catch (error) {
      console.warn('Failed to read for you recipes cache', error);
    }

    if (!usedCache) {
      await refreshForYouRecipes();
    }
  }, [refreshForYouRecipes, prefetchImages]);

  const loadQuickRecipes = useCallback(async () => {
    let usedCache = false;
    try {
      const entries = await AsyncStorage.multiGet([
        QUICK_RECIPES_CACHE_DATE_KEY,
        QUICK_RECIPES_CACHE_KEY,
      ]);
      const cachedDate = entries[0][1];
      const cachedRecipes = entries[1][1];
      const todayKey = getTodayKey();

      if (cachedDate === todayKey && cachedRecipes) {
        const parsed = parseCachedRecipes(cachedRecipes);
        if (parsed.length >= QUICK_RECIPES_FETCH_LIMIT) {
          setQuickRecipes(parsed);
          setQuickLoaded(true);
          prefetchImages(parsed);
          usedCache = true;
        }
      }
    } catch (error) {
      console.warn('Failed to read quick recipes cache', error);
    }

    if (!usedCache) {
      await refreshQuickRecipes();
    }
  }, [refreshQuickRecipes, prefetchImages]);

  const loadPopularRecipes = useCallback(async () => {
    let usedCache = false;
    try {
      const entries = await AsyncStorage.multiGet([
        POPULAR_RECIPES_CACHE_DATE_KEY,
        POPULAR_RECIPES_CACHE_KEY,
      ]);
      const cachedDate = entries[0][1];
      const cachedRecipes = entries[1][1];
      const todayKey = getTodayKey();

      if (cachedDate === todayKey && cachedRecipes) {
        const parsed = parseCachedRecipes(cachedRecipes);
        if (parsed.length > 0) {
          setPopularRecipes(parsed);
          setPopularLoaded(true);
          prefetchImages(parsed);
          usedCache = true;
        }
      }
    } catch (error) {
      console.warn('Failed to read popular recipes cache', error);
    }

    if (!usedCache) {
      await refreshPopularRecipes();
    }
  }, [refreshPopularRecipes, prefetchImages]);

  useEffect(() => {
    const ensureCacheVersion = async () => {
      const computeUserKey = () => {
        const id = getUserId();
        return id === DEFAULT_USER_ID ? 'guest' : `session:${id}`;
      };

      let storedManualVersion: string | null = null;
      let storedEditorPickVersion: string | null = null;
      let storedEditorPickUserKey: string | null = null;
      let storedLocale: string | null = null;
      let serverVersion: string | null = null;
      let shouldClearCache = false;
      const currentUserKey = computeUserKey();
      const currentLocale = normalizeLocale(i18n.language);

      try {
        storedManualVersion = await AsyncStorage.getItem(DISCOVER_CACHE_VERSION_KEY);
        if (storedManualVersion !== DISCOVER_CACHE_VERSION) {
          shouldClearCache = true;
        }

        storedEditorPickVersion = await AsyncStorage.getItem(EDITOR_PICK_CACHE_VERSION_KEY);
        if (storedEditorPickVersion !== EDITOR_PICK_CACHE_VERSION) {
          shouldClearCache = true;
        }

        storedLocale = await AsyncStorage.getItem(DISCOVER_LOCALE_KEY);
        if (storedLocale !== currentLocale) {
          shouldClearCache = true;
        }

        const storedUserKey = await AsyncStorage.getItem(DISCOVER_USER_KEY);
        if (storedUserKey !== currentUserKey) {
          shouldClearCache = true;
          setForYouRecipes([]);
          setQuickRecipes([]);
          setPopularRecipes([]);
          setRecentlyViewedRecipes([]);
          setRecentlyCookedRecipes([]);
          setForYouLoaded(false);
          setQuickLoaded(false);
          setPopularLoaded(false);
          setRecentlyViewedLoaded(false);
          setRecentlyCookedLoaded(false);

          await AsyncStorage.multiRemove([
            RECENTLY_VIEWED_STORAGE_KEY,
            RECENTLY_COOKED_STORAGE_KEY,
            RECENT_RECIPE_QUEUE_KEY,
          ]);
        }

        storedEditorPickUserKey = await AsyncStorage.getItem(EDITOR_PICK_USER_KEY);
        if (storedEditorPickUserKey !== currentUserKey) {
          shouldClearCache = true;
        }

        try {
          serverVersion = await getRecipesDataVersion();
          const storedServerVersion = await AsyncStorage.getItem(DISCOVER_DATA_VERSION_KEY);
          if (storedServerVersion !== serverVersion) {
            shouldClearCache = true;
          }
        } catch (error) {
          console.warn('Failed to fetch recipes data version', error);
        }

        if (shouldClearCache) {
          setCacheReady(false);
          await AsyncStorage.multiRemove([
            FOR_YOU_RECIPES_CACHE_KEY,
            FOR_YOU_RECIPES_CACHE_DATE_KEY,
            QUICK_RECIPES_CACHE_KEY,
            QUICK_RECIPES_CACHE_DATE_KEY,
            POPULAR_RECIPES_CACHE_KEY,
            POPULAR_RECIPES_CACHE_DATE_KEY,
            RECENTLY_VIEWED_STORAGE_KEY,
            RECENTLY_COOKED_STORAGE_KEY,
            RECENT_RECIPE_QUEUE_KEY,
            EDITOR_PICK_CACHE_KEY,
            EDITOR_PICK_CACHE_DATE_KEY,
            EDITOR_PICK_CACHE_VERSION_KEY,
            EDITOR_PICK_USER_KEY,
          ]);
        }

        if (storedManualVersion !== DISCOVER_CACHE_VERSION) {
          await AsyncStorage.setItem(DISCOVER_CACHE_VERSION_KEY, DISCOVER_CACHE_VERSION);
        }

        if (storedEditorPickVersion !== EDITOR_PICK_CACHE_VERSION) {
          await AsyncStorage.setItem(EDITOR_PICK_CACHE_VERSION_KEY, EDITOR_PICK_CACHE_VERSION);
        }

        if (storedUserKey !== currentUserKey) {
          await AsyncStorage.setItem(DISCOVER_USER_KEY, currentUserKey);
        }

        if (storedEditorPickUserKey !== currentUserKey) {
          await AsyncStorage.setItem(EDITOR_PICK_USER_KEY, currentUserKey);
        }

        if (serverVersion) {
          await AsyncStorage.setItem(DISCOVER_DATA_VERSION_KEY, serverVersion);
        }

        await AsyncStorage.setItem(DISCOVER_LOCALE_KEY, currentLocale);
      } catch (error) {
        console.warn('Failed to reset discover recipes cache', error);
      } finally {
        setCacheReady(true);
      }
    };

    ensureCacheVersion();
  }, [i18n.language]);

  const loadEditorPick = useCallback(async () => {
    // In DEV_MODE, use the hardcoded featured recipe directly
    if (DEV_MODE) {
      setEditorPick(featuredRecipe as Recipe);
      return;
    }

    let usedCache = false;
    try {
      const entries = await AsyncStorage.multiGet([
        EDITOR_PICK_CACHE_DATE_KEY,
        EDITOR_PICK_CACHE_KEY,
      ]);
      const cachedDate = entries[0][1];
      const cachedRecipe = entries[1][1];
      const todayKey = getTodayKey();

      if (cachedDate === todayKey && cachedRecipe) {
        const parsed = JSON.parse(cachedRecipe) as Recipe;
        if (parsed?.id) {
          setEditorPick(parsed);
          usedCache = true;
        }
      }
    } catch (error) {
      console.warn('Failed to read editor pick cache', error);
    }

    if (!usedCache) {
      await refreshEditorPick();
    }
  }, [refreshEditorPick]);

  useEffect(() => {
    if (!cacheReady) return;
    if (initialEditorPickLoadStartedRef.current) return;
    initialEditorPickLoadStartedRef.current = true;
    loadEditorPick();
  }, [cacheReady, loadEditorPick]);

  useEffect(() => {
    if (!cacheReady) return;
    if (initialForYouLoadStartedRef.current) return;
    initialForYouLoadStartedRef.current = true;
    loadForYouRecipes();
  }, [cacheReady, loadForYouRecipes]);

  useEffect(() => {
    if (!cacheReady) return;
    if (initialQuickLoadStartedRef.current) return;
    initialQuickLoadStartedRef.current = true;
    loadQuickRecipes();
  }, [cacheReady, loadQuickRecipes]);

  useEffect(() => {
    if (!cacheReady) return;
    if (initialPopularLoadStartedRef.current) return;
    initialPopularLoadStartedRef.current = true;
    loadPopularRecipes();
  }, [cacheReady, loadPopularRecipes]);

  useEffect(() => {
    if (!cacheReady) return;
    if (initialRecentlyViewedLoadStartedRef.current) return;
    initialRecentlyViewedLoadStartedRef.current = true;
    void refreshRecentlyViewedRecipes();
  }, [cacheReady, refreshRecentlyViewedRecipes]);

  useEffect(() => {
    if (!cacheReady) return;
    if (initialRecentlyCookedLoadStartedRef.current) return;
    initialRecentlyCookedLoadStartedRef.current = true;
    void refreshRecentlyCookedRecipes();
  }, [cacheReady, refreshRecentlyCookedRecipes]);

  useEffect(() => {
    if (!cacheReady) return;
    if (initialImportedLoadStartedRef.current) return;
    initialImportedLoadStartedRef.current = true;
    void refreshImportedRecipes();
  }, [cacheReady, refreshImportedRecipes]);

  useFocusEffect(
    useCallback(() => {
      let isActive = true;
      const run = async () => {
        if (focusInFlightRef.current) {
          return;
        }
        const now = Date.now();
        focusInFlightRef.current = true;


        try {
          const {
            refreshRecentlyViewedRecipes: refreshViewed,
            refreshRecentlyCookedRecipes: refreshCooked,
            refreshDiscoverData: refreshDiscover,
            refreshImportedRecipes: refreshImported,
            getBackendTokenForRequest: getTokenForRequest,
          } = focusCallbacksRef.current;

          const pendingBeforeSync = await hasPendingRecentRecipeQueue();

          if (pendingBeforeSync) {
            const token = await getTokenForRequest();
            await syncRecentRecipeQueue({ token });
          }

          if (!isActive) return;


          // Recent sections should update promptly when returning to Discover.
          if (now - lastRecentHandledAtRef.current >= DISCOVER_RECENT_FOCUS_THROTTLE_MS) {
            lastRecentHandledAtRef.current = now;
            await refreshViewed();
            await refreshCooked();
          }

          if (now - lastImportedHandledAtRef.current >= DISCOVER_RECENT_FOCUS_THROTTLE_MS) {
            lastImportedHandledAtRef.current = now;
            await refreshImported();
          }

          // Heavier refresh (For You / Quick / Popular) stays throttled.
          if (now - lastFocusHandledAtRef.current >= DISCOVER_FOCUS_THROTTLE_MS) {
            lastFocusHandledAtRef.current = now;
            if (consumeNeedsDiscoverRefresh()) {
              await refreshDiscover();
            }
          }
        } finally {
          focusInFlightRef.current = false;
        }
      };
      void run();

      return () => {
        isActive = false;
      };
    }, [])
  );

  useEffect(() => {
    const unsubscribe = subscribeRecentRecipes((event) => {
      if (event.type === 'viewed') {
        setRecentlyViewedRecipes((prev) => {
          const next = mergeRecentRecipe(prev, event.recipe, RECENTLY_VIEWED_LIMIT);
          void setRecentlyViewedLocal(next);
          return next;
        });
        setRecentlyViewedLoaded(true);
        return;
      }

      setRecentlyCookedRecipes((prev) => {
        const next = mergeRecentRecipe(prev, event.recipe, RECENTLY_COOKED_LIMIT);
        void setRecentlyCookedLocal(next);
        return next;
      });
      setRecentlyCookedLoaded(true);
    });

    return unsubscribe;
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;

    const scheduleNextRefresh = () => {
      const now = new Date();
      const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      const delay = Math.max(nextMidnight.getTime() - now.getTime(), 0);

      timer = setTimeout(async () => {
        await refreshDiscoverData();
        scheduleNextRefresh();
      }, delay);
    };

    scheduleNextRefresh();

    return () => {
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [refreshDiscoverData]);

  const forYouFallbackData = useMemo(() => [], []);
  const quickFallbackData = useMemo(() => [], []);
  const popularFallbackData = useMemo(() => [], []);
  const recentlyViewedFallbackData = useMemo(() => [], []);
  const recentlyCookedFallbackData = useMemo(() => [], []);
  const importedFallbackData = useMemo(() => [], []);
  // useMemo 是 React 的 hook，用來記住（快取）計算結果，避免每次重新渲染都重算。

  const forYouSectionData = forYouLoaded ? forYouRecipes : forYouFallbackData;
  const forYouSectionPreview = forYouLoaded
    ? forYouRecipes.slice(0, FOR_YOU_RECIPES_DISPLAY_LIMIT)
    : forYouFallbackData;
  const quickSectionData = quickLoaded ? quickRecipes : quickFallbackData;
  const quickSectionPreview = quickLoaded
    ? quickRecipes.slice(0, QUICK_RECIPES_DISPLAY_LIMIT)
    : quickFallbackData;
  const popularSectionData = popularLoaded ? popularRecipes : popularFallbackData;
  const recentlyViewedSectionData = recentlyViewedLoaded
    ? recentlyViewedRecipes
    : recentlyViewedFallbackData;
  const recentlyCookedSectionData = recentlyCookedLoaded
    ? recentlyCookedRecipes
    : recentlyCookedFallbackData;
  const importedSectionData = importedLoaded ? importedRecipes : importedFallbackData;
  const importedSectionPreview = importedLoaded
    ? importedRecipes.slice(0, IMPORTED_RECIPES_DISPLAY_LIMIT)
    : importedFallbackData;

  const sections = useMemo(() => {
    // DEV_MODE: Use hardcoded recipes with AI-generated local images
    if (DEV_MODE) {
      return devModeSections.map((section) => ({
        title: section.title,
        key: section.title,
        data: section.data,
      }));
    }

    // Production mode: Use data from backend API
    const baseSections = [
      { title: t('recipes.sections.recommendations'), key: 'For You', data: forYouSectionPreview },
      { title: t('recipes.sections.quickRecipes'), key: 'Quick & Easy', data: quickSectionPreview },
      { title: t('recipes.sections.popular'), key: 'Popular This Week', data: popularSectionData },
    ];

    // Keep the catalogue useful for a new visitor before preferences exist.
    if (Platform.OS === 'web') {
      for (const section of baseSections) {
        if (!section.data.length) {
          const curated = devModeSections.find(item => item.title === section.key);
          if (curated) section.data = curated.data as Recipe[];
        }
      }
    }
    const sectionsWithViewed = !recentlyViewedLoaded || recentlyViewedSectionData.length === 0
      ? baseSections
      : [
          ...baseSections,
          { title: t('recipes.sections.recent'), key: 'Recently Viewed', data: recentlyViewedSectionData },
        ];

    const sectionsWithCooked = !recentlyCookedLoaded || recentlyCookedSectionData.length === 0
      ? sectionsWithViewed
      : [
          ...sectionsWithViewed,
          { title: t('recipes.sections.recentlyCooked'), key: 'Recently Cooked', data: recentlyCookedSectionData },
        ];

    return [
      ...sectionsWithCooked,
      { title: t('recipes.sections.userImport'), key: 'User Import', data: importedSectionPreview },
    ];
  }, [
    t,
    forYouSectionPreview,
    quickSectionPreview,
    popularSectionData,
    importedSectionPreview,
    recentlyViewedSectionData,
    recentlyViewedLoaded,
    recentlyCookedSectionData,
    recentlyCookedLoaded,
  ]);

  const handleRecipePress = (recipe: Recipe) => {
    navigation.navigate('RecipeDetail', { recipe });
  };

  const handleImportedRecipePress = useCallback(async (recipe: Recipe) => {
    try {
      const fullRecipe = await getImportedRecipeAsRecipe(recipe.id);
      navigation.navigate('RecipeDetail', { recipe: fullRecipe });
    } catch (error) {
      console.warn('Failed to fetch imported recipe detail', error);
      navigation.navigate('RecipeDetail', { recipe });
    }
  }, [navigation]);

  const handleSectionPress = (title: string, key?: string) => {
    const sectionKey = key || title;

    // In DEV_MODE, always use data from sections array
    if (DEV_MODE) {
      const section = sections.find((s) => s.key === sectionKey);
      if (section) {
        navigation.navigate('SectionDetail', { title, recipes: section.data });
      }
      return;
    }

    const selected = sections.find(section => section.key === sectionKey);
    if (Platform.OS === 'web' && selected?.data.some(recipe => !!recipe.localImage)) {
      navigation.navigate('SectionDetail', {title, recipes: selected.data});
      return;
    }
    if (sectionKey === 'For You') {
      navigation.navigate('SectionDetail', { title, recipes: forYouSectionData });
      return;
    }

    if (sectionKey === 'Quick & Easy') {
      navigation.navigate('SectionDetail', { title, recipes: quickSectionData });
      return;
    }

    if (sectionKey === 'User Import') {
      navigation.navigate('SectionDetail', {
        title,
        recipes: importedSectionData,
        source: 'imported',
      });
      return;
    }

    const section = sections.find((s) => s.key === sectionKey);
    if (section) {
      navigation.navigate('SectionDetail', { title, recipes: section.data });
    }
  };

  const copy = useCopy();
  const viewport = useWindowDimensions();
  const addFridgePhoto = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes:['images'], quality:0.8 });
      if (!result.canceled && result.assets[0]?.uri) {
        navigation.navigate('AIModal', { images:[result.assets[0].uri] });
      }
    } catch {
      window.alert(copy('This photo could not be opened. Try another image.', '无法打开这张照片，请尝试其他图片。'));
    }
  };
  const handleFridgePhotoDrop = useCallback((images: DroppedImageFile[]) => {
    const uris = images.map((image) => image.uri).slice(0, 4);
    if (uris.length > 0) {
      navigation.navigate('AIModal', { images: uris });
    }
  }, [navigation]);
  const handleFridgePhotoDropError = useCallback((code: ImageDropErrorCode) => {
    if (code === 'size') {
      window.alert(copy('That image is too large. Please choose one under 15 MB.', '图片太大了，请选择小于 15 MB 的图片。'));
    } else if (code === 'type' || code === 'empty') {
      window.alert(copy('Please drop an image file (JPG, PNG, WebP, GIF).', '请拖入图片文件（JPG、PNG、WebP、GIF）。'));
    }
  }, [copy]);
  const fridgeDropOverlay = (
    <View style={{ flex: 1, borderRadius: 24, backgroundColor: 'rgba(24,62,48,0.14)', alignItems: 'center', justifyContent: 'center', padding: 8 }}>
      <Text style={{ color: '#183e30', fontWeight: '700', fontSize: 13, textAlign: 'center' }}>
        {copy('Drop photo to ask AI', '松开即可让 AI 识别')}
      </Text>
    </View>
  );
  const renderFridgePhotoAction = (selected: boolean) => (
    <ImageDropZone
      style={{ borderRadius: 24 }}
      onDropImages={handleFridgePhotoDrop}
      onDropError={handleFridgePhotoDropError}
      overlay={fridgeDropOverlay}
    >
      <Action label={copy('＋  Add fridge photo','＋  上传冰箱照片')} selected={selected} onPress={addFridgePhoto}/>
    </ImageDropZone>
  );
  const desktopScrollRef = React.useRef<ScrollView>(null);
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'web' || viewport.width < 900) return;
      const savedY = savedDesktopHomeScroll;
      if (savedY <= 0) return;
      const timer = setTimeout(() => {
        desktopScrollRef.current?.scrollTo({ y: savedY, animated: false });
      }, 0);
      return () => clearTimeout(timer);
    }, [viewport.width])
  );
  if (Platform.OS === 'web' && viewport.width >= 900) {
    const columns = viewport.width >= 1180 ? 4 : 3;
    const span = (Math.min(viewport.width - 104, 1160) - (columns - 1) * 22) / columns;
    const editorTime = formatRecipeTime((editorPick?.prepTime || 0) + (editorPick?.cookTime || 0));
    const editorCalories = editorPick ? formatCalories(editorPick) : null;
    return (
      <ScrollView
        ref={desktopScrollRef}
        style={{ flex: 1, backgroundColor: '#faf9f4' }}
        contentContainerStyle={{ paddingVertical: 30, paddingBottom: 72, paddingHorizontal: 44 }}
        onScroll={(event) => {
          savedDesktopHomeScroll = event.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={16}
      >
        <View style={{ width: '100%', maxWidth: 1160, alignSelf: 'center', gap: 30 }}>
          <View style={[desk.row,{justifyContent:'space-between'}]}>
            <View style={{flex:1,minWidth:0,gap:8}}>
              <Text accessibilityRole="header" style={desk.title}>{copy('What’s in your fridge?', '冰箱里有什么？')}</Text>
              <Text style={desk.text}>{copy('Start with a photo or tell me what you have.', '上传照片，或告诉我手边有哪些食材。')}</Text>
            </View>
            <Action label={copy('✦  Ask AI','✦  问 AI')} onPress={()=>navigation.navigate('AIModal')}/>
            {renderFridgePhotoAction(true)}
          </View>
          {editorPick && (
            <TouchableOpacity accessibilityRole="button" onPress={() => handleRecipePress(editorPick)}
              style={{ flexDirection: 'row', backgroundColor: '#183e30', borderRadius: 18, overflow: 'hidden' }}>
              <RecipeImage
                source={editorPick.localImage || (editorPick.image ? { uri: editorPick.image } : null)}
                style={{ width: '52%', height: Math.min(334, Math.max(264, viewport.height*0.37)) }}
                placeholderStyle={{ backgroundColor: '#2c5845' }}
              />
              <View style={{ flex: 1, minWidth: 0, padding: 40, justifyContent: 'center', gap: 18 }}>
                <Text style={{ color: '#d6e6b1', letterSpacing: 3, fontSize: 12 }}>EDITOR’S PICK</Text>
                <Text numberOfLines={3} style={{ color: '#fffaf0', fontFamily: 'Georgia, serif', fontSize: columns === 4 ? 46 : 36, lineHeight: columns === 4 ? 54 : 43 }}>{editorPick.title}</Text>
                <Text style={{ color: '#fffaf0', fontSize: 16 }}>
                  {editorTime}{editorCalories ? `   ·   ${editorCalories}` : ''}{'     ↗'}
                </Text>
              </View>
            </TouchableOpacity>
          )}
          {sections.map(section => section.data.length > 0 && (
            <View key={section.key} style={{gap: 18}}>
              <TouchableOpacity accessibilityRole="button" onPress={() => handleSectionPress(section.title, section.key)}
                style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}>
                <Text style={{fontFamily:'Georgia, serif',fontSize:30,color:'#203e31'}}>{section.title}</Text>
                <Text style={{fontSize:24,color:'#315b40'}}>→</Text>
              </TouchableOpacity>
              <View style={{flexDirection:'row',flexWrap:'wrap',gap:22}}>
                {section.data.slice(0,columns).map(recipe => {
                  const calories = formatCalories(recipe);
                  return (
                  <TouchableOpacity key={recipe.id} accessibilityRole="button" style={{width:span,gap:9}}
                    onPress={() => section.key === 'User Import' ? handleImportedRecipePress(recipe) : handleRecipePress(recipe)}>
                    <View style={{width:'100%',height:Math.round(span*0.68),borderRadius:14,overflow:'hidden',backgroundColor:'#eeeade'}}>
                      <RecipeImage
                        source={recipe.localImage || (recipe.image ? { uri: recipe.image } : null)}
                        style={{width:'100%',height:'100%'}}
                        placeholderStyle={{width:'100%',height:'100%'}}
                      />
                    </View>
                    <Text numberOfLines={2} style={{fontSize:18,lineHeight:23,fontWeight:'600',color:'#203e31',minHeight:46}}>{recipe.title}</Text>
                    <Text style={{color:'#58695d'}}>
                      {formatRecipeTime((recipe.prepTime || 0) + (recipe.cookTime || 0))}{calories ? `   ·   ${calories}` : ''}
                    </Text>
                  </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          ))}
        </View>
      </ScrollView>
    );
  }

  return (
    <BlurScreenWrapper title={t('navigation.tabs.discover')}>
      {isBottomRefreshing ? (
        <View
          pointerEvents="none"
          style={[styles.topRefreshIndicator, { top: headerHeight + Spacing.sm }]}
        >
          <ActivityIndicator size="small" color={Colors.textSecondary} />
        </View>
      ) : null}
      <ScrollView
        style={styles.container}
        contentContainerStyle={{ paddingTop: headerHeight, paddingBottom: tabBarHeight }}
        showsVerticalScrollIndicator={false}
        onScroll={handleDiscoverScroll}
        scrollEventThrottle={16}
        refreshControl={
          <RefreshControl
            refreshing={isPullRefreshing}
            onRefresh={() => void refreshDiscoverRecommendations({ showTopOverlay: false })}
            tintColor={Colors.textSecondary}
            colors={[Colors.textSecondary]}
          />
        }
      >
        {Platform.OS === 'web' && (
          <View style={{marginHorizontal:16,marginTop:46,marginBottom:14,gap:14}}>
            <Text accessibilityRole="header" style={{fontFamily:'Georgia, serif',fontSize:viewport.width<360?25:30,letterSpacing:-.9,color:'#183e30'}}>
              {copy('What’s in your fridge?', '冰箱里有什么？')}
            </Text>
            <View style={desk.row}>
              {renderFridgePhotoAction(true)}
              <Action label={copy('Ask AI','问 AI')} onPress={()=>navigation.navigate('AIModal')}/>
            </View>
          </View>
        )}
        {/* Featured Recipe */}
        {editorPick ? (
          <View style={styles.featuredContainer}>
            <FeaturedCard
              recipe={editorPick}
              onPress={() => handleRecipePress(editorPick)}
            />
          </View>
        ) : null}

        {/* Horizontal Sections */}
        {sections.map((section) => (
          <HorizontalSection
            key={section.key}
            title={section.title}
            data={section.data}
            onRecipePress={section.key === 'User Import' ? handleImportedRecipePress : handleRecipePress}
            onSectionPress={(title) => handleSectionPress(title, section.key)}
          />
        ))}
      </ScrollView>
    </BlurScreenWrapper>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topRefreshIndicator: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 50,
    elevation: 6,
  },
  featuredContainer: {
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.lg,
  },
  featuredCard: {
    width: '100%',
    aspectRatio: Platform.OS === 'web' ? 1.17 : 1 / ASPECT_RATIO,
    borderRadius: BorderRadius.xl,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: Colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  featuredImage: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  cardGradient: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: '50%',
  },
  featuredOverlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: Spacing.lg,
  },
  featuredLabel: {
    color: '#F7945F',
    fontFamily: 'Handwritten',
    fontSize: 32,
    marginBottom: 0,
  },
  featuredTitle: {
    color: Colors.surface,
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '700',
  },
  featuredMeta: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  featuredMetaText: {
    color: 'rgba(255,255,255,0.9)',
    ...Typography.footnote,
  },
  featuredMetaDot: {
    color: 'rgba(255,255,255,0.6)',
    marginHorizontal: Spacing.xs,
  },
  section: {
    marginBottom: Spacing.lg,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingHorizontal: Spacing.md,
    marginBottom: Spacing.xs,
    gap: Spacing.xs,
  },
  sectionTitle: {
    color: Colors.text,
    ...Typography.title2,
    fontWeight: '600',
  },
  horizontalList: {
    paddingHorizontal: Spacing.md,
    gap: Spacing.sm,
  },
  card: {
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    borderRadius: BorderRadius.lg,
    borderCurve: 'continuous',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardImage: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  cardContent: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: Spacing.md,
    paddingTop: Spacing.lg,
  },
  cardTitle: {
    color: Colors.surface,
    ...Typography.footnote,
    fontWeight: '600',
    marginBottom: 6,
  },
  difficultyRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  difficultyContainer: {
    flexDirection: 'row',
    gap: 3,
  },
  difficultyCapsule: {
    width: 3,
    height: 8,
    borderRadius: 1.5,
    backgroundColor: 'rgba(255,255,255,0.3)',
  },
  difficultyCapsuleActive: {
    backgroundColor: 'rgba(255,255,255,0.9)',
  },
  timeText: {
    color: 'rgba(255,255,255,0.5)',
    fontSize: 11,
    fontWeight: '500',
    marginLeft: 6,
  },
  cardMeta: {
    color: 'rgba(255,255,255,0.85)',
    ...Typography.caption,
  },
  featuredInnerBorder: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: BorderRadius.xl,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
  },
  cardInnerBorder: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: BorderRadius.lg,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
  },
});

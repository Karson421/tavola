import { pendingCover } from '../services/recipeCovers';
import React, { useState, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  useWindowDimensions,
  Platform,
  LayoutAnimation,
  UIManager,
  InteractionManager,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useTranslation } from 'react-i18next';

import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import { SymbolView } from 'expo-symbols';
import { ChevronLeft } from 'lucide-react-native';
import { Play, CalendarPlus, Sparkle, Clock, Fire, Star, Plus, CaretDown, ShoppingCart, Heart } from 'phosphor-react-native';
import { Colors, Spacing, BorderRadius, Typography } from '../constants';
import { BlurScreenWrapper } from '../components/BlurScreenWrapper';
import { ScheduleBottomSheet } from '../components/ScheduleBottomSheet';
import { PortionBottomSheet } from '../components/PortionBottomSheet';
import { AddIngredientsBottomSheet } from '../components/AddIngredientsBottomSheet';
import { getIngredientEmoji } from '../utils/ingredientEmoji';
import { useQueue } from '../context/QueueContext';
import { useToast } from '../context/ToastContext';
import { useGrocery } from '../context/GroceryContext';
import type { RootStackParamList } from '../types';
import { recordRecentRecipeCook, recordRecentRecipeView } from '../services/recentRecipeSync';
import { touchRecentlyCookedLocal, touchRecentlyViewedLocal } from '../services/localRecentRecipes';
import { emitRecentRecipes } from '../utils/recentRecipesEvents';
import { getRecipeById } from '../services/api/recipeApi';
import { DEV_MODE } from '../config/devMode';
import { isLocalFavorite, toggleLocalFavorite } from '../services/localFavorites';
import { getFavoriteStatus, toggleFavorite } from '../services/api/favoritesApi';
import {localImageRecipeIds} from '../data/homePageData';
import { isAIRecipeId, saveLocalAIRecipe } from '../services/localAIRecipes';
import * as ImagePicker from 'expo-image-picker';
import { RecipeImage } from '../components/RecipeImage';
import { formatCalories, formatIngredientAmount, isNonScalableIngredient } from '../utils/recipeDisplay';



if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

const RECENT_LOCAL_LIMIT = 20;
type NavigationProp = NativeStackNavigationProp<RootStackParamList>;
type DetailRouteProp = RouteProp<RootStackParamList, 'RecipeDetail'>;

function formatTime(minutes: number): string {
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  return `${minutes}m`;
}

function formatQuantity(quantity: number): string {
  // Remove unnecessary decimal places
  if (Number.isInteger(quantity)) {
    return quantity.toString();
  }
  // Round to 1 decimal place if needed
  const rounded = Math.round(quantity * 10) / 10;
  if (Number.isInteger(rounded)) {
    return rounded.toString();
  }
  return rounded.toString();
}

function formatScheduledTimeShort(date: Date, locale: string, isZh: boolean): string {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const scheduledDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());

  const timeStr = date.toLocaleTimeString(locale, {
    hour: isZh ? '2-digit' : 'numeric',
    minute: '2-digit',
    hour12: !isZh
  });

  if (scheduledDay.getTime() === today.getTime()) {
    return isZh ? `今天 ${timeStr}` : `Today at ${timeStr}`;
  } else if (scheduledDay.getTime() === tomorrow.getTime()) {
    return isZh ? `明天 ${timeStr}` : `Tomorrow at ${timeStr}`;
  } else {
    const dateStr = date.toLocaleDateString(locale, {
      month: 'short',
      day: 'numeric'
    });
    return isZh ? `${dateStr} ${timeStr}` : `${dateStr} at ${timeStr}`;
  }
}

export function RecipeDetailScreen() {
  const [scheduled, setScheduled] = useState(false);
  const [scheduledAt, setScheduledAt] = useState<Date | null>(null);
  const [planDayOffset, setPlanDayOffset] = useState(() => {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes() >= 18 * 60 + 30 ? 1 : 0;
  });
  const [planTime, setPlanTime] = useState('18:30');
  const [planError, setPlanError] = useState('');
  const viewport = useWindowDimensions();
  const inset = Math.max(32, (viewport.width - 1180) / 2);
  const photoWidth = Math.min(530, (viewport.width - inset * 2) * 0.45);
  const desktop = Platform.OS === 'web' && viewport.width >= 900;
  const { t, i18n } = useTranslation();
  const navigation = useNavigation<NavigationProp>();
  const route = useRoute<DetailRouteProp>();
  const { recipe: initialRecipe } = route.params;
  const [recipe, setRecipe] = useState(initialRecipe);
  const recipeId = initialRecipe.id;
  const favouriteKey = localImageRecipeIds.includes(recipeId)
    ? '00000000-0000-4000-8000-'+recipeId.padStart(12,'0')
    : recipeId;
  const isAIRecipe = isAIRecipeId(recipeId);
  useEffect(() => {
    if (!isAIRecipe || initialRecipe.image) return;
    let active = true;
    pendingCover(recipeId)?.then(image => {
      if (active && image) setRecipe(prev => ({...prev, image}));
    });
    return () => {active = false;};
  }, [recipeId, isAIRecipe, initialRecipe.image]);
  const { addToQueue } = useQueue();
  const { showToast } = useToast();
  const { addToGrocery, addMultipleToGrocery } = useGrocery();
  const [showAllIngredients, setShowAllIngredients] = useState(false);
  const [portions, setPortions] = useState(1);
  const [isScheduleSheetVisible, setIsScheduleSheetVisible] = useState(false);
  const [isPortionSheetVisible, setIsPortionSheetVisible] = useState(false);
  const [isAddIngredientsSheetVisible, setIsAddIngredientsSheetVisible] = useState(false);
  const [pendingIngredient, setPendingIngredient] = useState<{ name: string; quantity: number; unit: string } | null>(null);
  const [isAddingAll, setIsAddingAll] = useState(false);
  const [detailsReady, setDetailsReady] = useState(false);
  const [isFavorite, setIsFavorite] = useState(false);
  const [favoriteLoading, setFavoriteLoading] = useState(false);

  // Save AI recipe to local storage so it can be retrieved later (for favorites, etc.)
  useEffect(() => {
    if (isAIRecipe) {
      saveLocalAIRecipe(recipe).catch((error) => {
        console.warn('Failed to save AI recipe locally', error);
      });
    }
  }, [isAIRecipe, recipe]);

  // Check favorite status on mount
  useEffect(() => {
    const checkFavoriteStatus = async () => {
      // AI recipes always use local storage
      if (isAIRecipe) {
        const localFav = await isLocalFavorite(recipeId);
        setIsFavorite(localFav);
        return;
      }

      if (/^[0-9a-f-]{36}$/i.test(favouriteKey)) {
        // User is logged in - check from API
        try {
          const status = await getFavoriteStatus(favouriteKey);
          setIsFavorite(status.isFavorite);
        } catch (error) {
          console.warn('Failed to get favorite status from API', error);
          // Fallback to local
          const localFav = await isLocalFavorite(recipeId);
          setIsFavorite(localFav);
        }
      } else {
        // Not logged in or DEV_MODE - check local storage
        const localFav = await isLocalFavorite(recipeId);
        setIsFavorite(localFav);
      }
    };
    checkFavoriteStatus();
  }, [recipeId, isAIRecipe, favouriteKey]);

  const handleToggleFavorite = useCallback(async () => {
    if (favoriteLoading) return;
    setFavoriteLoading(true);

    try {
      // AI recipes always use local storage
      if (isAIRecipe) {
        const newStatus = await toggleLocalFavorite(recipeId);
        setIsFavorite(newStatus);
        showToast({
          title: newStatus ? t('recipes.addedToFavorites') : t('recipes.removedFromFavorites'),
          icon: 'heart',
        });
        setFavoriteLoading(false);
        return;
      }

      if (/^[0-9a-f-]{36}$/i.test(favouriteKey)) {
        // User is logged in - use API
        const result = await toggleFavorite({ recipeId:favouriteKey });
        setIsFavorite(result.isFavorite);
        showToast({
          title: result.isFavorite ? t('recipes.addedToFavorites') : t('recipes.removedFromFavorites'),
          icon: 'heart',
        });
      } else {
        // Not logged in or DEV_MODE - use local storage
        const newStatus = await toggleLocalFavorite(recipeId);
        setIsFavorite(newStatus);
        showToast({
          title: newStatus ? t('recipes.addedToFavorites') : t('recipes.removedFromFavorites'),
          icon: 'heart',
        });
      }
    } catch (error) {
      console.error('Failed to toggle favorite', error);
      showToast({
        title: t('error'),
      });
    } finally {
      setFavoriteLoading(false);
    }
  }, [recipeId, isAIRecipe, favouriteKey, favoriteLoading, showToast, t]);

  useEffect(() => {
    const task = InteractionManager.runAfterInteractions(() => {
      emitRecentRecipes({ type: 'viewed', recipe });
      touchRecentlyViewedLocal(recipe, RECENT_LOCAL_LIMIT).catch((error) => {
        console.warn('Failed to persist local recently viewed recipe', error);
      });
      recordRecentRecipeView(recipe.id).catch((error) => {
        console.warn('Failed to record recipe view', error);
      });
    });

    return () => task.cancel();
  }, [recipe]);

  useEffect(() => {
    // Skip API call in DEV_MODE - use local data from route params
    if (DEV_MODE || isAIRecipe || /^\d+$/.test(recipeId)) {
      return;
    }

    let isMounted = true;

    const refreshRecipe = async () => {
      try {
        const updated = await getRecipeById(recipeId);
        if (isMounted) {
          setRecipe(updated);
        }
      } catch (error) {
        console.warn('Failed to refresh recipe detail', error);
      }
    };

    void refreshRecipe();
    return () => {
      isMounted = false;
    };
  }, [i18n.language, recipeId, isAIRecipe]);

  useEffect(() => {
    const task = InteractionManager.runAfterInteractions(() => {
      setDetailsReady(true);
    });

    return () => task.cancel();
  }, []);

  const handlePlayPress = () => {
    InteractionManager.runAfterInteractions(() => {
      emitRecentRecipes({ type: 'cooked', recipe });
      touchRecentlyCookedLocal(recipe, RECENT_LOCAL_LIMIT).catch((error) => {
        console.warn('Failed to persist local recently cooked recipe', error);
      });
      recordRecentRecipeCook(recipe.id).catch((error) => {
        console.warn('Failed to record cooking log', error);
      });
    });
    navigation.navigate('StepPlayback', { recipe });
  };

  const handleCalendarPress = useCallback(() => {
    setIsScheduleSheetVisible(true);
  }, []);

  const handleScheduleClose = useCallback(() => {
    setIsScheduleSheetVisible(false);
  }, []);

  const handleScheduleSelect = useCallback((date: Date, isImmediate: boolean) => {
    if (isImmediate) {
      // Cook now - navigate to step playback
      navigation.navigate('StepPlayback', { recipe });
    } else {
      // Scheduled - add to queue with scheduled time
      addToQueue(recipe, date);
      const isZh = i18n.language.startsWith('zh');
      showToast({
        title: t('recipes.addedToQueue'),
        subtitle: formatScheduledTimeShort(date, isZh ? 'zh-CN' : 'en-NZ', isZh),
        icon: 'calendar',
      });
    }
  }, [navigation, recipe, addToQueue, showToast, t, i18n.language]);

  const handlePortionPress = useCallback(() => {
    setIsPortionSheetVisible(true);
  }, []);

  const handlePortionClose = useCallback(() => {
    setIsPortionSheetVisible(false);
  }, []);

  const handleComparePantryPress = useCallback(async () => {
    try {
      if (Platform.OS === 'web') {
        // On web, let the user pick a photo from files (drag-and-drop also works in the AI screen).
        const result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'],
          quality: 0.8,
        });
        if (!result.canceled && result.assets[0]) {
          navigation.navigate('AIModal', {
            recipe,
            images: [result.assets[0].uri],
            autoSendPrompt: 'comparePantry',
          });
        }
        return;
      }
      // Request camera permission
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') return;

      // Open camera directly
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.8,
      });

      if (!result.canceled && result.assets[0]) {
        // Navigate to AI modal with recipe, photo
        // Use special marker 'comparePantry' to trigger compare pantry mode
        navigation.navigate('AIModal', {
          recipe,
          images: [result.assets[0].uri],
          autoSendPrompt: 'comparePantry',
        });
      }
    } catch (error) {
      console.warn('Failed to pick pantry photo', error);
    }
  }, [navigation, recipe]);

  const handlePortionSelect = useCallback((newPortions: number) => {
    setPortions(newPortions);
    showToast({
      title: `${newPortions} ${t('recipes.portion')}${newPortions > 1 ? 's' : ''}`,
      icon: 'check',
    });
  }, [showToast, t]);

  const language = i18n.language || 'en';

  const getGroceryEntry = useCallback((name: string, quantity: number, unit: string) => {
    const unscalable = isNonScalableIngredient(quantity, unit);
    const amount = formatIngredientAmount(quantity, unit, portions, language);
    if (unscalable) {
      return { name, quantity: undefined as number | undefined, unit: amount, display: amount };
    }
    return {
      name,
      quantity: quantity * portions,
      unit,
      display: formatQuantity(quantity * portions) + (unit ? ` ${unit}` : ''),
    };
  }, [portions, language]);

  const handleAddIngredientToGrocery = useCallback((name: string, quantity: number, unit: string) => {
    // Directly add to grocery without confirmation
    const capitalizedName = name.charAt(0).toUpperCase() + name.slice(1);
    const emoji = getIngredientEmoji(name);
    const entry = getGroceryEntry(name, quantity, unit);
    addToGrocery(entry.name, entry.quantity, entry.unit, recipe.title);
    showToast({
      title: t('recipes.addedToGroceries'),
      subtitle: `${capitalizedName} · ${entry.display}`,
      emoji: emoji || '🥣',
    });
  }, [getGroceryEntry, addToGrocery, recipe.title, showToast, t]);

  const handleConfirmAddIngredient = useCallback(() => {
    if (pendingIngredient) {
      const capitalizedName = pendingIngredient.name.charAt(0).toUpperCase() + pendingIngredient.name.slice(1);
      const emoji = getIngredientEmoji(pendingIngredient.name);
      const entry = getGroceryEntry(pendingIngredient.name, pendingIngredient.quantity, pendingIngredient.unit);
      addToGrocery(entry.name, entry.quantity, entry.unit, recipe.title);
      showToast({
        title: t('recipes.addedToGroceries'),
        subtitle: `${capitalizedName} · ${entry.display}`,
        emoji: emoji || '🥣',
      });
      setPendingIngredient(null);
    }
  }, [pendingIngredient, getGroceryEntry, addToGrocery, recipe.title, showToast, t]);

  const handleAddIngredientsSheetClose = useCallback(() => {
    setIsAddIngredientsSheetVisible(false);
    setPendingIngredient(null);
    setIsAddingAll(false);
  }, []);

  const handleAddAllIngredients = useCallback(() => {
    setPendingIngredient(null);
    setIsAddingAll(true);
    setIsAddIngredientsSheetVisible(true);
  }, []);

  const handleConfirmAddAllIngredients = useCallback(async () => {
    // 批量添加所有食材（"少许/适量"等文字不参与份量缩放）
    const itemsToAdd = recipe.ingredients.map((ingredient) => {
      const entry = getGroceryEntry(ingredient.name, ingredient.quantity, ingredient.unit);
      return {
        name: entry.name,
        quantity: entry.quantity,
        unit: entry.unit,
        sourceRecipe: recipe.title,
      };
    });

    await addMultipleToGrocery(itemsToAdd);

    showToast({
      title: t('recipes.addedToGroceries'),
      subtitle: t('recipes.ingredientsCount', { count: recipe.ingredients.length }),
      emoji: '🛒',
      duration: 4500,
      actionLabel: t('recipes.viewGroceries'),
      onAction: () => navigation.navigate('MainTabs', { screen: 'Groceries' } as never),
    });
    setIsAddIngredientsSheetVisible(false);
  }, [recipe.ingredients, recipe.title, getGroceryEntry, addMultipleToGrocery, showToast, t, navigation]);

  const totalTime = (recipe.prepTime || 0) + (recipe.cookTime || 0);
  const caloriesLabel = formatCalories(recipe);
  const displayedIngredients = showAllIngredients
    ? recipe.ingredients
    : recipe.ingredients.slice(0, 6);
  const hasMoreIngredients = recipe.ingredients.length > 6;
  const planDays = Array.from({ length: 7 }, (_, offset) => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() + offset);
    return date;
  });
  const planPresets = [
    { label: i18n.language.startsWith('zh') ? '早餐' : 'Breakfast', time: '08:00' },
    { label: i18n.language.startsWith('zh') ? '午餐' : 'Lunch', time: '12:30' },
    { label: i18n.language.startsWith('zh') ? '晚餐' : 'Dinner', time: '18:30' },
  ];
  const handleDesktopSchedule = () => {
    const date = new Date(planDays[planDayOffset] ?? planDays[0]);
    const [hours, minutes] = planTime.split(':').map(Number);
    if (Number.isNaN(hours) || Number.isNaN(minutes)) {
      setPlanError(i18n.language.startsWith('zh') ? '请选择时间。' : 'Choose a time.');
      return;
    }
    date.setHours(hours, minutes, 0, 0);
    if (date.getTime() <= Date.now()) {
      setPlanError(i18n.language.startsWith('zh') ? '请选择未来的时间。' : 'Choose a future time.');
      return;
    }
    setPlanError('');
    handleScheduleSelect(date, false);
    setScheduled(true);
    setScheduledAt(date);
  };

  useEffect(() => {
    // Desktop has room in the right-hand column: show the full ingredient list.
    if (desktop) setShowAllIngredients(true);
  }, [desktop]);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <BlurScreenWrapper
        title=""
        hideHeader={desktop}
        showBackButton
        backButtonColor={Colors.text}
        backButtonLabel={i18n.language.startsWith('zh') ? '返回' : 'Back'}
        headerRight={
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={isFavorite ? (i18n.language.startsWith('zh') ? '取消收藏' : 'Remove from saved') : (i18n.language.startsWith('zh') ? '收藏食谱' : 'Save recipe')}
            style={[styles.favoriteButton, isFavorite && styles.favoriteButtonActive]}
            onPress={handleToggleFavorite}
            disabled={favoriteLoading}
          >
            {Platform.OS === 'ios' ? (
              <SymbolView
                name={isFavorite ? 'heart.fill' : 'heart'}
                size={24}
                tintColor={isFavorite ? '#FF3B30' : Colors.text}
              />
            ) : (
              <Heart
                size={24}
                color={isFavorite ? '#FF3B30' : Colors.text}
                weight={isFavorite ? 'fill' : 'regular'}
              />
            )}
          </TouchableOpacity>
        }
      >
        {desktop && (
          <View style={{ position: 'absolute', top: 18, left: inset, right: inset, zIndex: 30, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Go back"
                onPress={() => navigation.goBack()}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 2, height: 44, paddingLeft: 8, paddingRight: 14, borderRadius: 22, backgroundColor: '#fff', borderWidth: 1, borderStyle: 'solid', borderColor: '#dfe6da' }}
              >
                <ChevronLeft size={18} color="#204938" />
                <Text style={{ color: '#204938', fontSize: 13, fontWeight: '600' }}>{i18n.language.startsWith('zh') ? '返回' : 'Back'}</Text>
              </TouchableOpacity>
              <TouchableOpacity accessibilityRole="button" onPress={() => navigation.navigate('MainTabs', { screen: 'Discover' } as never)}>
                <Text style={{ fontFamily: 'Georgia, serif', fontSize: 22, color: '#183e30', letterSpacing: -0.3 }}>Tavöla</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={isFavorite ? (i18n.language.startsWith('zh') ? '取消收藏' : 'Remove from saved') : (i18n.language.startsWith('zh') ? '收藏食谱' : 'Save recipe')}
              onPress={handleToggleFavorite}
              disabled={favoriteLoading}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 7, height: 44, paddingHorizontal: 15, borderRadius: 22, backgroundColor: isFavorite ? '#fff1f1' : '#fff', borderWidth: 1, borderStyle: 'solid', borderColor: isFavorite ? '#f2c9cb' : '#dfe6da' }}
            >
              <Heart size={17} color={isFavorite ? '#d64545' : '#204938'} weight={isFavorite ? 'fill' : 'regular'} />
              <Text style={{ color: isFavorite ? '#b23a3a' : '#204938', fontSize: 13, fontWeight: '600' }}>
                {isFavorite ? (i18n.language.startsWith('zh') ? '已收藏' : 'Saved') : (i18n.language.startsWith('zh') ? '收藏' : 'Save')}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Fixed Hero Section */}
        <View style={[styles.heroContainer, desktop ? {right:undefined,top:96,left:inset,width:photoWidth,height:Math.min(photoWidth*1.05,Math.max(320,viewport.height-132)),borderRadius:20,overflow:'hidden'} : {height:viewport.height/2}]}>
          <RecipeImage
            source={recipe.localImage || (recipe.image ? { uri: recipe.image } : null)}
            style={styles.heroImage}
            placeholderStyle={styles.heroImage}
            placeholderLabel={recipe.title}
          />
          <LinearGradient
            colors={['transparent', 'rgba(0,0,0,0.8)']}
            style={styles.heroGradient}
          />
          <View style={styles.heroContent}>
            <Text style={[styles.heroTitle, desktop && {fontSize: 34, lineHeight: 40}]} numberOfLines={4}>{recipe.title}</Text>
            <View style={styles.metaRow}>
              {/* Rating */}
              {recipe.rating !== undefined && (
                <View style={styles.metaItem}>
                  {Platform.OS === 'ios' ? (
                    <SymbolView name="star.fill" size={16} tintColor="#FFD700" />
                  ) : (
                    <Star size={16} color="#FFD700" weight="fill" />
                  )}
                  <Text style={styles.metaText}>{recipe.rating.toFixed(1)}</Text>
                </View>
              )}
              {/* Difficulty */}
              <View style={styles.metaItem}>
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
              </View>
              {/* Time */}
              <View style={styles.metaItem}>
                {Platform.OS === 'ios' ? (
                  <SymbolView name="clock" size={16} tintColor={Colors.surface} />
                ) : (
                  <Clock size={16} color={Colors.surface} />
                )}
                <Text style={styles.metaText}>{formatTime(totalTime)}</Text>
              </View>
              {/* Calories - hidden when missing/unknown */}
              {caloriesLabel && (
                <View style={styles.metaItem}>
                  {Platform.OS === 'ios' ? (
                    <SymbolView name="flame" size={16} tintColor={Colors.surface} />
                  ) : (
                    <Fire size={16} color={Colors.surface} />
                  )}
                  <Text style={styles.metaText}>{caloriesLabel}</Text>
                </View>
              )}
            </View>
          </View>
        </View>

        {/* Scrollable Content Cards */}
        <ScrollView
          style={[styles.scrollView, desktop && {marginLeft:inset+photoWidth+20,marginRight:inset}]}
          contentContainerStyle={{paddingTop: desktop ? 76 : viewport.height/2 - Spacing.lg}}
          showsVerticalScrollIndicator={false}
          bounces={false}
          overScrollMode="never"
        >
          <View style={styles.contentContainer}>
            <View style={styles.actionButtonsRow}>
              <TouchableOpacity accessibilityRole="button" style={styles.actionButton} onPress={handlePlayPress}>
                {Platform.OS === 'ios' ? (
                  <SymbolView name="play.fill" size={22} tintColor="#FFFFFF" />
                ) : (
                  <Play size={22} color="#FFFFFF" weight="fill" />
                )}
                <Text style={styles.actionButtonText}>{t('recipes.start')}</Text>
              </TouchableOpacity>
              <View style={styles.actionButtonsSpacer} />
              {!desktop && <TouchableOpacity
                style={[styles.iconButton, { backgroundColor: '#FAEAD1' }]}
                accessibilityRole="button" accessibilityLabel={i18n.language.startsWith('zh')?'计划这道菜':'Plan this meal'}
                onPress={handleCalendarPress}
              >
                {Platform.OS === 'ios' ? (
                  <SymbolView name="calendar" size={22} tintColor="#FFBB38" />
                ) : (
                  <CalendarPlus size={22} color="#FFBB38" weight="fill" />
                )}
              </TouchableOpacity>}
              <TouchableOpacity
                style={[styles.iconButton, { backgroundColor: '#DFE1F5', marginLeft: 4 }]}
                accessibilityRole="button" accessibilityLabel={i18n.language.startsWith('zh')?'询问这道菜':'Ask AI about this recipe'}
                onPress={() => navigation.navigate('AIModal', { recipe })}
              >
                {Platform.OS === 'ios' ? (
                  <SymbolView name="sparkles" size={22} tintColor="#636FE4" />
                ) : (
                  <Sparkle size={22} color="#636FE4" weight="fill" />
                )}
              </TouchableOpacity>
            </View>

            {desktop && (
              <View style={{ marginBottom: 22, padding: 18, borderRadius: 20, backgroundColor: '#fff', borderWidth: 1, borderStyle: 'solid', borderColor: '#e2e7da', gap: 14 }}>
                {scheduled && scheduledAt ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
                    <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: '#e3f1e4', alignItems: 'center', justifyContent: 'center' }}>
                      <Text style={{ color: '#216a45', fontSize: 18, fontWeight: '700' }}>✓</Text>
                    </View>
                    <View style={{ flex: 1, minWidth: 190 }}>
                      <Text style={{ fontFamily: 'Georgia, serif', fontSize: 20, color: '#183e30' }}>
                        {i18n.language.startsWith('zh') ? '已加入周计划' : 'Added to your week plan'}
                      </Text>
                      <Text style={{ color: '#5d7263', fontSize: 13, marginTop: 2 }}>
                        {formatScheduledTimeShort(
                          scheduledAt,
                          i18n.language.startsWith('zh') ? 'zh-CN' : 'en-NZ',
                          i18n.language.startsWith('zh')
                        )}
                      </Text>
                    </View>
                    <TouchableOpacity
                      accessibilityRole="button"
                      onPress={() => navigation.navigate('MainTabs', { screen: 'Planner' } as never)}
                      style={{ paddingHorizontal: 16, minHeight: 44, borderRadius: 22, backgroundColor: '#204938', justifyContent: 'center', alignItems: 'center' }}
                    >
                      <Text style={{ color: '#fffdf5', fontWeight: '600', fontSize: 13 }}>
                        {i18n.language.startsWith('zh') ? '查看周计划 →' : 'View week plan →'}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      accessibilityRole="button"
                      onPress={() => { setScheduled(false); setScheduledAt(null); }}
                      style={{ paddingHorizontal: 14, minHeight: 44, borderRadius: 22, backgroundColor: '#eef1e7', justifyContent: 'center', alignItems: 'center' }}
                    >
                      <Text style={{ color: '#204938', fontWeight: '600', fontSize: 13 }}>
                        {i18n.language.startsWith('zh') ? '再安排一次' : 'Plan another'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <>
                    <View style={{ gap: 4 }}>
                      <Text style={{ fontFamily: 'Georgia, serif', fontSize: 22, color: '#183e30' }}>
                        {i18n.language.startsWith('zh') ? '安排这顿饭' : 'Plan this meal'}
                      </Text>
                      <Text style={{ color: '#67796a', fontSize: 13, lineHeight: 19 }}>
                        {i18n.language.startsWith('zh') ? '选择日期和时间，它会出现在你的周计划里。' : 'Pick a day and time — it will appear in your week plan.'}
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      {planDays.map((date, index) => {
                        const active = planDayOffset === index;
                        const label = index === 0
                          ? (i18n.language.startsWith('zh') ? '今天' : 'Today')
                          : index === 1
                            ? (i18n.language.startsWith('zh') ? '明天' : 'Tomorrow')
                            : date.toLocaleDateString(i18n.language.startsWith('zh') ? 'zh-CN' : 'en-NZ', { weekday: 'short' });
                        return (
                          <button
                            key={index}
                            type="button"
                            aria-pressed={active}
                            aria-label={date.toLocaleDateString(i18n.language.startsWith('zh') ? 'zh-CN' : 'en-NZ', { weekday: 'long', month: 'short', day: 'numeric' })}
                            onClick={() => { setPlanDayOffset(index); setPlanError(''); }}
                            style={{
                              display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2,
                              minWidth: 62, padding: '9px 6px', borderRadius: 14,
                              border: active ? '1px solid #204938' : '1px solid #dde4d8',
                              background: active ? '#204938' : '#faf9f4',
                              color: active ? '#fffdf5' : '#204938',
                              cursor: 'pointer', font: 'inherit',
                            }}
                          >
                            <span style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.6, opacity: 0.75 }}>{label}</span>
                            <strong style={{ fontFamily: 'Georgia, serif', fontSize: 18, fontWeight: 500, lineHeight: '22px' }}>{date.getDate()}</strong>
                            <span style={{ fontSize: 10, opacity: 0.7 }}>{date.toLocaleDateString(i18n.language.startsWith('zh') ? 'zh-CN' : 'en-NZ', { month: 'short' })}</span>
                          </button>
                        );
                      })}
                    </View>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                      {planPresets.map((preset) => {
                        const active = planTime === preset.time;
                        return (
                          <button
                            key={preset.time}
                            type="button"
                            aria-pressed={active}
                            onClick={() => { setPlanTime(preset.time); setPlanError(''); }}
                            style={{
                              padding: '0px 14px', minHeight: 44, borderRadius: 999,
                              border: active ? '1px solid #204938' : '1px solid #dde4d8',
                              background: active ? '#eef1e7' : '#fff',
                              color: '#204938', cursor: 'pointer', font: 'inherit', fontSize: 13, fontWeight: 600,
                            }}
                          >
                            {preset.label} · {preset.time}
                          </button>
                        );
                      })}
                      <label style={{ display: 'flex', alignItems: 'center', gap: 7, marginLeft: 'auto', color: '#5d7263', fontSize: 12 }}>
                        {i18n.language.startsWith('zh') ? '自定义' : 'Custom'}
                        <input
                          aria-label={i18n.language.startsWith('zh') ? '自定义时间' : 'Custom time'}
                          type="time"
                          value={planTime}
                          onChange={(event) => { setPlanTime(event.target.value); setPlanError(''); }}
                          style={{ padding: '7px 10px', minHeight: 44, boxSizing: 'border-box', borderRadius: 10, border: '1px solid #dde4d8', background: '#faf9f4', color: '#204938', font: 'inherit', fontSize: 13 }}
                        />
                      </label>
                    </View>
                    {planError ? <Text style={{ color: '#a14d3b', fontSize: 12 }}>{planError}</Text> : null}
                    <button
                      type="button"
                      onClick={handleDesktopSchedule}
                      style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 48, borderRadius: 24, border: 0, background: '#204938', color: '#fffdf5', font: 'inherit', fontSize: 15, fontWeight: 700, cursor: 'pointer' }}
                    >
                      <CalendarPlus size={18} color="#fffdf5" weight="fill" />
                      {i18n.language.startsWith('zh') ? '加入周计划' : 'Schedule'}
                    </button>
                  </>
                )}
              </View>
            )}
            {detailsReady ? (
              <>
                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionTitle}>{t('recipes.ingredients')}</Text>
                  {desktop ? (
                    <View style={[styles.portionSelector, {gap: 6, paddingHorizontal: 8}]}>
                      <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityLabel={language.startsWith('zh') ? '减少份量' : 'Decrease portions'}
                        onPress={() => setPortions((prev) => Math.max(1, prev - 1))}
                        disabled={portions <= 1}
                        style={{minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', opacity: portions <= 1 ? 0.35 : 1}}
                      >
                        <Text style={[styles.portionText, {fontSize: 20}]}>−</Text>
                      </TouchableOpacity>
                      <Text style={styles.portionText}>
                        {portions} {language.startsWith('zh') ? '份' : `portion${portions > 1 ? 's' : ''}`}
                      </Text>
                      <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityLabel={language.startsWith('zh') ? '增加份量' : 'Increase portions'}
                        onPress={() => setPortions((prev) => Math.min(12, prev + 1))}
                        disabled={portions >= 12}
                        style={{minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', opacity: portions >= 12 ? 0.35 : 1}}
                      >
                        <Text style={[styles.portionText, {fontSize: 20}]}>+</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <TouchableOpacity style={styles.portionSelector} onPress={handlePortionPress}>
                      <Text style={styles.portionText}>{portions} {t('recipes.portion')}{portions > 1 ? 's' : ''}</Text>
                      {Platform.OS === 'ios' ? (
                        <SymbolView name="chevron.down" size={14} tintColor={Colors.text} />
                      ) : (
                        <CaretDown size={14} color={Colors.text} weight="bold" />
                      )}
                    </TouchableOpacity>
                  )}
                </View>
                {displayedIngredients.map((ingredient, index) => {
                  const emoji = getIngredientEmoji(ingredient.name);
                  const isLast = showAllIngredients
                    ? index === recipe.ingredients.length - 1
                    : index === displayedIngredients.length - 1 && !hasMoreIngredients;
                  return (
                    <View key={index} style={[
                      styles.ingredientRow,
                      isLast && styles.ingredientRowLast,
                    ]}>
                      <View style={styles.emojiContainer}>
                        <Text style={styles.ingredientEmoji}>{emoji || '🥣'}</Text>
                      </View>
                      <View style={styles.ingredientTextContainer}>
                        <Text style={styles.ingredientName}>
                          {ingredient.name.charAt(0).toUpperCase() + ingredient.name.slice(1)}
                        </Text>
                        <Text style={styles.ingredientQuantity}>
                          {formatIngredientAmount(ingredient.quantity, ingredient.unit, portions, language)}
                        </Text>
                      </View>
                      <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityLabel={`${language.startsWith('zh') ? '加入购物清单：' : 'Add to groceries: '}${ingredient.name}`}
                        style={styles.addToGroceryButton}
                        onPress={() => handleAddIngredientToGrocery(ingredient.name, ingredient.quantity, ingredient.unit)}
                      >
                        {Platform.OS === 'ios' ? (
                          <SymbolView name="plus" size={18} tintColor={Colors.textSecondary} />
                        ) : (
                          <Plus size={18} color={Colors.textSecondary} weight="bold" />
                        )}
                      </TouchableOpacity>
                    </View>
                  );
                })}
                {hasMoreIngredients && !showAllIngredients && (
                  <View style={styles.viewAllOverlay}>
                    <LinearGradient
                      colors={['rgba(242,242,247,0)', 'rgba(242,242,247,0.8)', 'rgba(242,242,247,1)']}
                      locations={[0, 0.3, 1]}
                      style={styles.viewAllGradient}
                    />
                    <TouchableOpacity
                      accessibilityRole="button"
                      style={styles.viewAllButton}
                      onPress={() => {
                        LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                        setShowAllIngredients(true);
                      }}
                    >
                      {Platform.OS === 'ios' ? (
                        <SymbolView name="chevron.down" size={14} tintColor={Colors.textSecondary} />
                      ) : (
                        <CaretDown size={14} color={Colors.textSecondary} weight="bold" />
                      )}
                      <Text style={styles.viewAllText}>{t('recipes.viewAll')}</Text>
                    </TouchableOpacity>
                  </View>
                )}

                <View style={styles.ingredientButtonsRow}>
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel={t('recipes.addIngredients')} style={styles.addIngredientsButton} onPress={handleAddAllIngredients}>
                    {Platform.OS === 'ios' ? (
                      <SymbolView name="cart.badge.plus" size={20} tintColor={Colors.surface} />
                    ) : (
                      <ShoppingCart size={20} color={Colors.surface} weight="fill" />
                    )}
                    <Text style={styles.addIngredientsText}>{t('recipes.addIngredients')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    accessibilityRole="button"
                    style={styles.comparePantryButton}
                    onPress={handleComparePantryPress}
                  >
                    {Platform.OS === 'ios' ? (
                      <SymbolView name="refrigerator" size={20} tintColor={Colors.text} />
                    ) : (
                      <ShoppingCart size={20} color={Colors.text} weight="fill" />
                    )}
                    <Text style={styles.comparePantryText}>{t('recipes.comparePantry')}</Text>
                  </TouchableOpacity>
                </View>

                <Text style={[styles.sectionTitle, { marginTop: Spacing.lg }]}>{t('recipes.method')}</Text>
                {recipe.steps.map((step, index) => (
                  <View key={index} style={[
                    styles.stepRow,
                    index === recipe.steps.length - 1 && styles.stepRowLast,
                  ]}>
                    <Text style={styles.stepNumber}>{index + 1}</Text>
                    <Text style={styles.stepText}>{step}</Text>
                  </View>
                ))}
              </>
            ) : (
              <Text style={styles.loadingText}>{t('recipes.loadingDetails')}</Text>
            )}

            {/* Bottom spacing */}
            <View style={{ height: Spacing.lg }} />
          </View>
        </ScrollView>
      </BlurScreenWrapper>
      <ScheduleBottomSheet
        isVisible={isScheduleSheetVisible}
        onClose={handleScheduleClose}
        onSchedule={handleScheduleSelect}
      />
      <PortionBottomSheet
        isVisible={isPortionSheetVisible}
        currentPortions={portions}
        onClose={handlePortionClose}
        onSelect={handlePortionSelect}
      />
      <AddIngredientsBottomSheet
        isVisible={isAddIngredientsSheetVisible}
        ingredientCount={isAddingAll ? recipe.ingredients.length : 1}
        onClose={handleAddIngredientsSheetClose}
        onAdd={isAddingAll ? handleConfirmAddAllIngredients : handleConfirmAddIngredient}
      />
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  // Favorite button in header
  favoriteButton: {
    width: 44,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  favoriteButtonActive: {},

  // Hero Section - Fixed at top
  heroContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,

  },
  heroImage: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  heroGradient: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: '60%',
  },
  heroContent: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: Spacing.lg,
    paddingBottom: Spacing.xl + Spacing.lg,
  },
  heroTitle: {
    color: Colors.surface,
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700',
    marginBottom: Spacing.md,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    rowGap: 6,
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: Spacing.lg,
    gap: 6,
  },
  metaText: {
    color: Colors.surface,
    fontSize: 14,
    fontWeight: '500',
  },
  difficultyContainer: {
    flexDirection: 'row',
    gap: 4,
  },
  difficultyCapsule: {
    width: 4,
    height: 14,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.3)',
  },
  difficultyCapsuleActive: {
    backgroundColor: Colors.surface,
  },
  // ScrollView
  scrollView: {
    flex: 1,
  },
  scrollContent: {

  },
  // Content Section
  contentContainer: {
    borderTopLeftRadius: BorderRadius.xl,
    borderTopRightRadius: BorderRadius.xl,
    backgroundColor: Colors.background,
    paddingTop: Spacing.lg,
    paddingHorizontal: Spacing.lg,
    minHeight: 500,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: Spacing.sm,
  },
  sectionTitle: {
    ...Typography.title2,
    color: Colors.text,
    fontWeight: '600',
  },
  portionSelector: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 44,
  },
  portionText: {
    color: Colors.text,
    fontSize: 14,
  },
  ingredientRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: Spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.border,
  },
  ingredientRowLast: {
    borderBottomWidth: 0,
  },
  emojiContainer: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#E5E5EA',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: Spacing.sm,
  },
  ingredientEmoji: {
    fontSize: 18,
  },
  ingredientTextContainer: {
    flex: 1,
    justifyContent: 'center',
  },
  ingredientName: {
    ...Typography.callout,
    color: Colors.text,
    fontWeight: '500',
  },
  ingredientQuantity: {
    ...Typography.footnote,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  addToGroceryButton: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewAllOverlay: {
    marginTop: -68,
    height: 68,
  },
  viewAllGradient: {
    ...StyleSheet.absoluteFillObject,
  },
  viewAllButton: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-end',
    gap: 4,
    paddingBottom: 24,
    opacity: 0.75,
  },
  viewAllText: {
    color: Colors.textSecondary,
    fontSize: 14,
    fontWeight: '500',
  },
  ingredientButtonsRow: {
    gap: Spacing.sm,
    marginTop: Spacing.md,
  },
  addIngredientsButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#292528',
    height: 48,
    borderRadius: BorderRadius.lg,
    borderCurve: 'continuous',
    gap: Spacing.xs,
  },
  addIngredientsText: {
    color: Colors.surface,
    fontSize: 17,
    fontWeight: '600',
  },
  comparePantryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFC684',
    height: 48,
    borderRadius: BorderRadius.lg,
    borderCurve: 'continuous',
    gap: Spacing.xs,
  },
  comparePantryText: {
    color: Colors.text,
    fontSize: 17,
    fontWeight: '600',
  },
  actionButtonsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    marginBottom: Spacing.lg,
  },
  actionButtonsSpacer: {
    flex: 1,
  },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1b4937',
    height: 48,
    paddingHorizontal: Spacing.xl,
    borderRadius: 999,
    gap: Spacing.xs,
  },
  actionButtonText: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '600',
  },
  iconButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: Colors.text,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: Spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.border,
  },
  stepRowLast: {
    borderBottomWidth: 0,
  },
  loadingText: {
    color: Colors.textSecondary,
    ...Typography.callout,
    textAlign: 'center',
    paddingVertical: Spacing.lg,
  },
  stepNumber: {
    color: Colors.text,
    fontSize: 40,
    fontFamily: 'Handwritten',
    marginRight: Spacing.sm,
    width: 28,
    textAlign: 'center',
  },
  stepText: {
    flex: 1,
    ...Typography.callout,
    color: Colors.text,
    lineHeight: 22,
  },
});

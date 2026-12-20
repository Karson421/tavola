import {Action, desk, useDesktop, useCopy} from '../components/KitchenDesktop';
import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { featuredRecipe, devModeSections } from '../data/homePageData';
import { DEV_MODE } from '../config/devMode';
import { getRecipeCalories, formatRecipeTime } from '../utils/recipeDisplay';
import {
  View,
  Text,
  FlatList, ScrollView,
  TouchableOpacity,
  Image,
  StyleSheet,
  Platform,
  useWindowDimensions,
  Animated as RNAnimated,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  useAnimatedScrollHandler,
  interpolate,
  Extrapolation,
  withTiming,
  Easing,
} from 'react-native-reanimated';
import Swipeable from 'react-native-gesture-handler/Swipeable';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { Trash } from 'lucide-react-native';
import { SymbolView } from 'expo-symbols';
import { BlurView } from 'expo-blur';
import { useTranslation } from 'react-i18next';
import { Colors, Spacing, BorderRadius, Typography } from '../constants';
import { BlurScreenWrapper, useBlurHeaderHeight } from '../components/BlurScreenWrapper';
import { RecipeImage } from '../components/RecipeImage';
import { useBlurTabBarHeight } from '../navigation/BlurTabBar';
import { useQueue, type QueueItem } from '../context/QueueContext';
import { useToast } from '../context/ToastContext';
import type { Recipe, RootStackParamList, RootTabParamList } from '../types';
import { isAIRecipeId } from '../services/localAIRecipes';
import { getPopularRecipes } from '../services/api/popularRecipesApi';
import { getQuickRecipes } from '../services/api/quickRecipesApi';
const IMAGE_SIZE = 80;

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

function formatTime(minutes: number): string {
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  return `${minutes}m`;
}

function formatRelativeTime(timestamp: number, locale: string, isZh: boolean): string {
  const now = Date.now();
  const diff = now - timestamp;
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);

  if (minutes < 1) return isZh ? '刚刚' : 'Just now';
  if (minutes < 60) return isZh ? `${minutes} 分钟前` : `${minutes}m ago`;
  if (hours < 24) return isZh ? `${hours} 小时前` : `${hours}h ago`;
  if (days === 1) return isZh ? '昨天' : 'Yesterday';
  if (days < 7) return isZh ? `${days} 天前` : `${days}d ago`;

  const date = new Date(timestamp);
  return date.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

function formatScheduledTime(timestamp: number, locale: string, isZh: boolean): string {
  const now = new Date();
  const scheduled = new Date(timestamp);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const scheduledDay = new Date(scheduled.getFullYear(), scheduled.getMonth(), scheduled.getDate());

  const timeStr = scheduled.toLocaleTimeString(locale, {
    hour: isZh ? '2-digit' : 'numeric',
    minute: '2-digit',
    hour12: !isZh
  });

  if (scheduledDay.getTime() === today.getTime()) {
    return isZh ? `今天 ${timeStr}` : `Today at ${timeStr}`;
  } else if (scheduledDay.getTime() === tomorrow.getTime()) {
    return isZh ? `明天 ${timeStr}` : `Tomorrow at ${timeStr}`;
  } else {
    const dateStr = scheduled.toLocaleDateString(locale, {
      month: 'short',
      day: 'numeric'
    });
    return isZh ? `${dateStr} ${timeStr}` : `${dateStr} at ${timeStr}`;
  }
}

// Threshold for triggering view switch (in pixels of overscroll)
const SWITCH_THRESHOLD = 80;

type ViewMode = 'upcoming' | 'past';

export function PlanScreen() {
  const { t, i18n } = useTranslation();
  const desktop = useDesktop();
  const viewport = useWindowDimensions();
  const compact = desktop && viewport.width < 1320;
  const copy = useCopy();
  const navigation = useNavigation<NavigationProp>();
  const tabNavigation = useNavigation<BottomTabNavigationProp<RootTabParamList>>();
  const headerHeight = useBlurHeaderHeight();
  const tabBarHeight = useBlurTabBarHeight();
  const [week,setWeek] = useState(0);
  const [undoState, setUndoState] = useState<{ label: string; run: () => void } | null>(null);
  const [dragOverDay, setDragOverDay] = useState<number | null>(null);
  const [libraryRecipes, setLibraryRecipes] = useState<Recipe[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState(false);
  const [recipeSearch, setRecipeSearch] = useState('');
  const [openDayPicker, setOpenDayPicker] = useState<string | null>(null);

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    setLibraryLoading(true);
    setLibraryError(false);
    Promise.allSettled([
      getPopularRecipes({ limit: 18 }),
      getQuickRecipes({ limit: 12 }),
    ])
      .then((results) => {
        if (cancelled) return;
        const merged: Recipe[] = [];
        const seen = new Set<string>();
        for (const result of results) {
          if (result.status !== 'fulfilled') continue;
          for (const recipe of result.value) {
            if (recipe?.id && !seen.has(recipe.id)) {
              seen.add(recipe.id);
              merged.push(recipe);
            }
          }
        }
        setLibraryRecipes(merged);
        setLibraryError(merged.length === 0);
      })
      .finally(() => {
        if (!cancelled) setLibraryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [desktop]);
  const { queue, addToQueue, rescheduleQueueItem, restoreQueueItem, removeFromQueueById } = useQueue();
  const { showToast } = useToast();
  const [viewMode, setViewMode] = useState<ViewMode>('upcoming');
  const [isTransitioning, setIsTransitioning] = useState(false);
  const pendingScrollToBottom = useRef(false);
  const listRef = useRef<FlatList<QueueItem>>(null);
  const swipeableRefs = useRef<Map<string, Swipeable | null>>(new Map());
  const openSwipeableId = useRef<string | null>(null);
  const canSwitch = useRef(true);
  // Initialize with actual value to avoid stale initial state
  const hasPastItemsRef = useRef<boolean>(false);
  const scrollY = useSharedValue(0);
  const contentHeight = useSharedValue(0);
  const layoutHeight = useSharedValue(0);
  const listOpacity = useSharedValue(1);
  const listTranslateY = useSharedValue(0);

  const closeAllSwipeables = useCallback((exceptId?: string) => {
    swipeableRefs.current.forEach((ref, id) => {
      if (id !== exceptId && ref) {
        ref.close();
      }
    });
    if (!exceptId) {
      openSwipeableId.current = null;
    }
  }, []);

  // Split queue into past and upcoming items
  const { pastItems, upcomingItems } = useMemo(() => {
    const now = Date.now();
    const past: QueueItem[] = [];
    const upcoming: QueueItem[] = [];

    queue.forEach((item) => {
      if (item.scheduledFor && item.scheduledFor < now) {
        past.push(item);
      } else {
        upcoming.push(item);
      }
    });

    return { pastItems: past, upcomingItems: upcoming };
  }, [queue]);

  // Display items based on current view mode
  const displayItems = useMemo(() => {
    return viewMode === 'upcoming' ? upcomingItems : pastItems;
  }, [viewMode, pastItems, upcomingItems]);

  // Handle scroll position when view mode changes
  useEffect(() => {
    // Reset all scroll-related values for fresh state
    // This ensures the bottom indicator doesn't flash when switching views
    scrollY.value = 0;
    contentHeight.value = 0;
    layoutHeight.value = 0;

    if (viewMode === 'past' && pastItems.length > 0) {
      // Set flag to scroll to bottom when content is ready
      pendingScrollToBottom.current = true;
    }
  }, [viewMode, pastItems.length, scrollY, contentHeight, layoutHeight]);

  const handleContentSizeChange = useCallback((_width: number, height: number) => {
    if (pendingScrollToBottom.current && height > 0) {
      pendingScrollToBottom.current = false;
      // For Past view, we want to show content from the top (offset 0)
      listRef.current?.scrollToOffset({ offset: 0, animated: false });
    }
  }, []);

  // Check if we can switch to the other view
  const canSwitchToPast = pastItems.length > 0;

  // Keep ref in sync for use in callbacks (avoid stale closures)
  // Also update synchronously during render to ensure latest value
  hasPastItemsRef.current = pastItems.length > 0;

  useEffect(() => {
    hasPastItemsRef.current = pastItems.length > 0;
  }, [pastItems.length]);

  // Auto-switch back to Upcoming if user is on Past view with no items
  // This handles edge cases where past items become empty while viewing
  useEffect(() => {
    if (viewMode === 'past' && pastItems.length === 0 && !isTransitioning) {
      setViewMode('upcoming');
    }
  }, [viewMode, pastItems.length, isTransitioning]);

  // Animated scroll handler to track scroll position
  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollY.value = event.contentOffset.y;
      contentHeight.value = event.contentSize.height;
      layoutHeight.value = event.layoutMeasurement.height;
    },
  });

  // Animated style for top indicator (pull down for past)
  const topIndicatorStyle = useAnimatedStyle(() => {
    const progress = interpolate(
      -scrollY.value,
      [0, SWITCH_THRESHOLD],
      [0, 1],
      Extrapolation.CLAMP
    );
    return {
      opacity: progress,
      transform: [
        { translateY: interpolate(progress, [0, 1], [-20, 0], Extrapolation.CLAMP) },
        { scale: interpolate(progress, [0, 1], [0.8, 1], Extrapolation.CLAMP) },
      ],
    };
  });

  // Animated style for bottom indicator (pull up for upcoming)
  const bottomIndicatorStyle = useAnimatedStyle(() => {
    // Don't show indicator if content dimensions haven't been measured yet
    // This prevents the indicator from flashing when switching views
    if (contentHeight.value === 0 || layoutHeight.value === 0) {
      return {
        opacity: 0,
        transform: [{ translateY: 20 }, { scale: 0.8 }],
      };
    }

    const maxOffset = contentHeight.value - layoutHeight.value;
    const overscroll = scrollY.value - maxOffset;
    const progress = interpolate(
      overscroll,
      [0, SWITCH_THRESHOLD],
      [0, 1],
      Extrapolation.CLAMP
    );
    return {
      opacity: progress,
      transform: [
        { translateY: interpolate(progress, [0, 1], [20, 0], Extrapolation.CLAMP) },
        { scale: interpolate(progress, [0, 1], [0.8, 1], Extrapolation.CLAMP) },
      ],
    };
  });

  // Animated style for list transition (fade + slide)
  const listAnimatedStyle = useAnimatedStyle(() => ({
    opacity: listOpacity.value,
    transform: [{ translateY: listTranslateY.value }],
  }));

  // Handle scroll end to trigger view switch
  const handleScrollEnd = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!canSwitch.current) return;

    const offsetY = event.nativeEvent.contentOffset.y;
    const eventContentHeight = event.nativeEvent.contentSize.height;
    const eventLayoutHeight = event.nativeEvent.layoutMeasurement.height;
    const maxOffset = eventContentHeight - eventLayoutHeight;

    const SLIDE_DISTANCE = 40;
    const animConfig = { duration: 180, easing: Easing.out(Easing.cubic) };

    // IMPORTANT: Always re-check hasPastItemsRef.current directly
    // This ensures we get the most up-to-date value
    // Only allow switching to Past if there are actually past items
    if (viewMode === 'upcoming' && hasPastItemsRef.current && offsetY < -SWITCH_THRESHOLD) {

      canSwitch.current = false;
      setIsTransitioning(true);
      // Slide down and fade out (going to Past = upward in time)
      listOpacity.value = withTiming(0, animConfig);
      listTranslateY.value = withTiming(SLIDE_DISTANCE, animConfig);
      setTimeout(() => {
        // Final check before actually switching - pastItems might have changed
        if (!hasPastItemsRef.current) {
          // Abort the switch, reset animation state
          listOpacity.value = withTiming(1, animConfig);
          listTranslateY.value = withTiming(0, animConfig);
          canSwitch.current = true;
          setIsTransitioning(false);
          return;
        }

        // Prepare initial position and change view
        listTranslateY.value = -SLIDE_DISTANCE;
        listOpacity.value = 0;

        // Change view mode first
        setViewMode('past');

        // Directly animate in after a short delay (let the FlatList re-render)
        // The previous approach of waiting for handleContentSizeChange was unreliable
        setTimeout(() => {
          listOpacity.value = withTiming(1, animConfig);
          listTranslateY.value = withTiming(0, animConfig);
          canSwitch.current = true;
          setTimeout(() => {
            setIsTransitioning(false);
          }, animConfig.duration);
        }, 50);
      }, animConfig.duration);
    } else if (viewMode === 'past') {
      const overscroll = offsetY - maxOffset;
      if (overscroll > SWITCH_THRESHOLD) {
        canSwitch.current = false;
        setIsTransitioning(true);
        // Slide up and fade out (going to Upcoming = forward in time)
        listOpacity.value = withTiming(0, animConfig);
        listTranslateY.value = withTiming(-SLIDE_DISTANCE, animConfig);
        setTimeout(() => {
          setViewMode('upcoming');
          // Prepare to slide in from bottom (scroll reset handled by useEffect)
          listTranslateY.value = SLIDE_DISTANCE;
          setTimeout(() => {
            // Slide in from bottom and fade in
            listOpacity.value = withTiming(1, animConfig);
            listTranslateY.value = withTiming(0, animConfig);
            canSwitch.current = true;
            // Wait for animation to complete before showing indicator
            setTimeout(() => {
              setIsTransitioning(false);
            }, animConfig.duration);
          }, 50);
        }, animConfig.duration);
      }
    }
  }, [viewMode, listOpacity, listTranslateY]);

  const handleRecipePress = useCallback((recipe: Recipe) => {
    if (openSwipeableId.current) {
      closeAllSwipeables();
      return;
    }
    // AI recipes should open in AIRecipeDetail (fullscreen modal)
    if (isAIRecipeId(recipe.id)) {
      navigation.navigate('AIRecipeDetail', { recipe });
    } else {
      navigation.navigate('RecipeDetail', { recipe });
    }
  }, [navigation, closeAllSwipeables]);

  const handlePlayPress = useCallback((recipe: Recipe) => {
    closeAllSwipeables();
    navigation.navigate('StepPlayback', { recipe });
  }, [navigation, closeAllSwipeables]);

  const handleDeleteItem = useCallback((itemId: string, recipeId: string, addedAt: number) => {
    swipeableRefs.current.get(itemId)?.close();
    const removed = queue.find(
      (entry) => entry.recipe.id === recipeId && entry.addedAt === addedAt
    );
    removeFromQueueById(recipeId, addedAt);
    if (removed) {
      showToast({
        title: copy('Removed from plan', '已从周计划移除'),
        subtitle: removed.recipe.title,
        icon: 'queue',
        duration: 4500,
        actionLabel: copy('Undo', '撤销'),
        onAction: () => restoreQueueItem(removed),
      });
    }
  }, [removeFromQueueById, queue, showToast, copy, restoreQueueItem]);

  const renderRightActions = useCallback((
    _progress: RNAnimated.AnimatedInterpolation<number>,
    dragX: RNAnimated.AnimatedInterpolation<number>,
    itemId: string,
    recipeId: string,
    addedAt: number
  ) => {
    const translateX = dragX.interpolate({
      inputRange: [-80, 0],
      outputRange: [0, 80],
      extrapolate: 'clamp',
    });

    return (
      <RNAnimated.View style={[styles.deleteActionContainer, { transform: [{ translateX }] }]}>
        <TouchableOpacity
          style={styles.deleteAction}
          accessibilityRole="button"
          accessibilityLabel={copy('Remove meal from plan', '从计划移除这顿饭')}
          onPress={() => handleDeleteItem(itemId, recipeId, addedAt)}
        >
          {Platform.OS === 'ios' ? (
            <SymbolView name="trash.fill" size={22} tintColor={Colors.surface} />
          ) : (
            <Trash size={22} color={Colors.surface} />
          )}
        </TouchableOpacity>
      </RNAnimated.View>
    );
  }, [handleDeleteItem]);

  const renderItem = ({ item, index }: { item: QueueItem; index: number }) => {
    const { recipe, addedAt, scheduledFor } = item;
    const totalTime = recipe.prepTime + recipe.cookTime;
    const isLast = index === displayItems.length - 1;
    const isPast = viewMode === 'past';
    const itemId = `${recipe.id}-${addedAt}`;

    // Show scheduled time if available, otherwise show when it was added
    const isZh = i18n.language.startsWith('zh');
    const locale = isZh ? 'zh-CN' : 'en-NZ';
    const timeLabel = scheduledFor
      ? formatScheduledTime(scheduledFor, locale, isZh)
      : formatRelativeTime(addedAt, locale, isZh);

    return (
      <Swipeable
        ref={(ref) => {
          swipeableRefs.current.set(itemId, ref);
        }}
        renderRightActions={(progress, dragX) => renderRightActions(progress, dragX, itemId, recipe.id, addedAt)}
        onSwipeableWillOpen={() => {
          closeAllSwipeables(itemId);
          openSwipeableId.current = itemId;
        }}
        onSwipeableClose={() => {
          if (openSwipeableId.current === itemId) {
            openSwipeableId.current = null;
          }
        }}
        overshootRight={false}
        friction={2}
        rightThreshold={40}
      >
        <View style={[styles.rowContainer, isPast && styles.recipeRowPast]}>
          <TouchableOpacity
            style={styles.recipeRow}
            onPress={() => handleRecipePress(recipe)}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={recipe.title}
          >
            <RecipeImage
              source={recipe.localImage || (recipe.image ? { uri: recipe.image } : null)}
              style={styles.recipeImage}
              placeholderStyle={styles.recipeImage}
              placeholderLabel={recipe.title}
            />
            <View style={styles.recipeInfo}>
              <View style={styles.timeRow}>
                <Text style={styles.addedTime}>{timeLabel}</Text>
                {isPast && Platform.OS !== 'web' && (
                  <Text style={styles.doneBadge}>{i18n.language.startsWith('zh') ? '已完成' : 'Done'}</Text>
                )}
              </View>
              <Text style={styles.recipeTitle} numberOfLines={2} ellipsizeMode="tail">{recipe.title}</Text>
              <View style={styles.actionRow}>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={copy('Start cooking ', '开始烹饪') + recipe.title}
                  style={styles.playButton}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  onPress={() => handlePlayPress(recipe)}
                  activeOpacity={0.7}
                >
                  {Platform.OS === 'ios' ? (
                    <SymbolView name="play.fill" size={12} tintColor={Colors.text} />
                  ) : (
                    <View style={styles.playIcon} />
                  )}
                  <Text style={styles.playButtonText}>{formatTime(totalTime)}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </TouchableOpacity>
          {!isLast && <View style={styles.divider} />}
        </View>
      </Swipeable>
    );
  };

  const renderEmptyState = () => (
    <View style={styles.emptyState}>
      <Text style={styles.emptyEmojiLarge}>{viewMode === 'upcoming' ? '🍽️' : '📋'}</Text>
      <Text style={styles.emptyTitle}>
        {viewMode === 'upcoming' ? t('queue.empty.upcomingTitle') : t('queue.empty.pastTitle')}
      </Text>
      <Text style={styles.emptySubtitle}>
        {viewMode === 'upcoming'
          ? t('queue.empty.upcomingSubtitle')
          : t('queue.empty.pastSubtitle')}
      </Text>
      {viewMode === 'upcoming' && (
        <TouchableOpacity
          style={styles.discoverButton}
          onPress={() => tabNavigation.navigate('Discover')}
          activeOpacity={0.7}
        >
          <Text style={styles.discoverButtonText}>{t('queue.browseRecipes')}</Text>
        </TouchableOpacity>
      )}
    </View>
  );

  if (desktop) {
    const h = React.createElement as any;
    const locale = i18n.language.startsWith('zh') ? 'zh-CN' : 'en-NZ';
    const today = new Date();
    const mondayOffset = (today.getDay() + 6) % 7;
    const days = Array.from({ length: 7 }, (_, i) =>
      new Date(today.getFullYear(), today.getMonth(), today.getDate() - mondayOffset + week * 7 + i)
    );
    const sameDay = (timestamp: number, date: Date) => {
      const value = new Date(timestamp);
      return (
        value.getFullYear() === date.getFullYear() &&
        value.getMonth() === date.getMonth() &&
        value.getDate() === date.getDate()
      );
    };
    const mealsByDay = days.map((date) =>
      queue
        .filter((item) => item.scheduledFor && sameDay(item.scheduledFor, date))
        .sort((a, b) => (a.scheduledFor || 0) - (b.scheduledFor || 0))
    );
    const unscheduled = queue.filter((item) => !item.scheduledFor);
    const allSampleRecipes: Recipe[] = DEV_MODE
      ? [featuredRecipe, ...devModeSections.flatMap((section) => section.data)]
      : [];
    const browsePool = DEV_MODE && allSampleRecipes.length ? allSampleRecipes : libraryRecipes;
    const searchTerm = recipeSearch.trim().toLowerCase();
    const browseCandidates = browsePool
      .filter((recipe, index, list) => list.findIndex((entry) => entry.id === recipe.id) === index)
      .filter((recipe) => !queue.some((item) => item.recipe.id === recipe.id))
      .filter((recipe) => !searchTerm || recipe.title.toLowerCase().includes(searchTerm));
    const candidates: { key: string; recipe: Recipe; existing?: QueueItem }[] = [
      ...unscheduled.map((item) => ({ key: `queue-${item.recipe.id}-${item.addedAt}`, recipe: item.recipe, existing: item })),
      ...browseCandidates.map((recipe) => ({ key: `browse-${recipe.id}`, recipe })),
    ];
    const renderDayChoices = (pickerKey: string, recipe: Recipe, existing?: QueueItem, inColumn = false) => {
      if (openDayPicker !== pickerKey) return null;
      const chips = h(
        'div',
        {
          role: 'group',
          'aria-label': `${copy('Choose a day for', '选择日期：')} ${recipe.title}`,
          style: { display: 'grid', gridTemplateColumns: inColumn ? 'repeat(2, minmax(0, 1fr))' : 'repeat(7, minmax(0, 1fr))', gap: inColumn ? 3 : 4 },
        },
        ...days.map((date, index) => {
          const isTodayCell = sameDay(today.getTime(), date);
          const isSelected = !!existing?.scheduledFor && sameDay(existing.scheduledFor, date);
          const existingSource = existing?.scheduledFor ? new Date(existing.scheduledFor) : null;
          const slotTime = new Date(
            date.getFullYear(),
            date.getMonth(),
            date.getDate(),
            existingSource ? existingSource.getHours() : 18,
            existingSource ? existingSource.getMinutes() : 0,
            0,
            0
          );
          const slotPassed = slotTime.getTime() <= Date.now();
          return h(
            'button',
            {
              key: index,
              type: 'button',
              'aria-label': slotPassed ? `${shortDay(date)} · ${copy('time passed', '时间已过')}` : shortDay(date),
              'aria-pressed': isSelected,
              'aria-disabled': slotPassed,
              disabled: slotPassed,
              onClick: (event: any) => {
                event.stopPropagation();
                if (slotPassed) return;
                scheduleRecipeOnDay(recipe, date, existing);
                setOpenDayPicker(null);
              },
              style: {
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 2,
                padding: inColumn ? '5px 2px' : '7px 2px',
                borderRadius: inColumn ? 8 : 10,
                border: isSelected ? '1px solid #204938' : '1px solid #dde4d8',
                background: isSelected ? '#204938' : isTodayCell ? '#f1f4ea' : '#fff',
                color: isSelected ? '#fffdf5' : '#204938',
                cursor: slotPassed ? 'not-allowed' : 'pointer',
                opacity: slotPassed ? 0.45 : 1,
                fontSize: 10,
                lineHeight: 1.15,
                font: 'inherit',
              },
            },
            h('span', { style: { textTransform: 'uppercase', letterSpacing: 0.5, fontSize: 10, opacity: 0.75 } }, date.toLocaleDateString(locale, { weekday: 'short' })),
            h('strong', { style: { fontFamily: 'Georgia, serif', fontSize: inColumn ? 13 : 15, fontWeight: 500, lineHeight: '16px' } }, String(date.getDate())),
            inColumn
              ? null
              : h('span', { style: { fontSize: 10, opacity: 0.75 } }, isTodayCell ? (slotPassed ? copy('Passed', '已过') : copy('Today', '今天')) : date.toLocaleDateString(locale, { month: 'short' }))
          );
        })
      );
      return h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 5 } },
        chips,
        existing
          ? h(
              'button',
              {
                type: 'button',
                onClick: (event: any) => {
                  event.stopPropagation();
                  unscheduleMeal(existing);
                  setOpenDayPicker(null);
                },
                style: {
                  width: '100%',
                  padding: '5px 8px',
                  borderRadius: 8,
                  border: '1px solid #eadbd3',
                  background: '#fff9f5',
                  color: '#8a422c',
                  fontFamily: 'inherit',
                  fontSize: 11,
                  fontWeight: 600,
                  cursor: 'pointer',
                },
              },
              copy('Move to unscheduled', '移到待安排')
            )
          : null
      );
    };
    const shortDay = (date: Date) => date.toLocaleDateString(locale, { weekday: 'short', month: 'numeric', day: 'numeric' });
    const rangeLabel = (date: Date) => date.toLocaleDateString(locale, { month: 'short', day: 'numeric' });

    const targetDateFor = (date: Date, existing?: QueueItem) => {
      const source = existing?.scheduledFor ? new Date(existing.scheduledFor) : null;
      const hours = source ? source.getHours() : 18;
      const minutes = source ? source.getMinutes() : 0;
      const target = new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate(),
        hours,
        minutes,
        0,
        0
      );
      // Never schedule into the past: a slot that has already passed rolls to
      // the next day at the same time.
      const now = Date.now();
      while (target.getTime() <= now) {
        target.setDate(target.getDate() + 1);
      }
      return target;
    };

    const scheduleRecipeOnDay = (recipe: Recipe, date: Date, existing?: QueueItem) => {
      const target = targetDateFor(date, existing);
      const resolvedExisting =
        existing ||
        queue.find((item) => item.recipe.id === recipe.id && !item.scheduledFor) ||
        queue.find((item) => item.recipe.id === recipe.id);
      const titleText = recipe.title;
      if (resolvedExisting) {
        const previous = resolvedExisting.scheduledFor;
        if (previous === target.getTime()) return;
        const addedAt = resolvedExisting.addedAt;
        rescheduleQueueItem(recipe.id, addedAt, target.getTime());
        setUndoState({
          label: copy(`Moved “${titleText}” to ${shortDay(date)}`, `已将“${titleText}”改到 ${shortDay(date)}`),
          run: () => {
            rescheduleQueueItem(recipe.id, addedAt, previous);
            setUndoState(null);
          },
        });
      } else {
        const addedAt = addToQueue(recipe, target);
        setUndoState({
          label: copy(`Planned “${titleText}”`, `已安排“${titleText}”`),
          run: () => {
            removeFromQueueById(recipe.id, addedAt);
            setUndoState(null);
          },
        });
      }
    };

    const unscheduleMeal = (item: QueueItem) => {
      const previous = item.scheduledFor;
      rescheduleQueueItem(item.recipe.id, item.addedAt, undefined);
      setUndoState({
        label: copy(`Moved “${item.recipe.title}” to Unscheduled`, `已将“${item.recipe.title}”移到待安排`),
        run: () => {
          rescheduleQueueItem(item.recipe.id, item.addedAt, previous);
          setUndoState(null);
        },
      });
    };

    const removeMeal = (item: QueueItem) => {
      removeFromQueueById(item.recipe.id, item.addedAt);
      setUndoState({
        label: copy(`Removed “${item.recipe.title}”`, `已移除“${item.recipe.title}”`),
        run: () => {
          restoreQueueItem(item);
          setUndoState(null);
        },
      });
    };

    const startDrag = (event: any, payload: { recipeId: string; addedAt?: number }) => {
      try {
        event.dataTransfer?.setData('text/plain', JSON.stringify(payload));
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
      } catch {
        // Drag data is best-effort; choose-date controls still work.
      }
    };

    const handleDropOnDay = (event: any, date: Date) => {
      event.preventDefault();
      setDragOverDay(null);
      try {
        const payload = JSON.parse(event.dataTransfer?.getData('text/plain') || '{}');
        if (!payload || typeof payload.recipeId !== 'string') return;
        const existing =
          queue.find(
            (item) =>
              item.recipe.id === payload.recipeId &&
              (payload.addedAt ? item.addedAt === payload.addedAt : !item.scheduledFor)
          ) || queue.find((item) => item.recipe.id === payload.recipeId);
        const recipe = existing?.recipe || allSampleRecipes.find((entry) => entry.id === payload.recipeId) || libraryRecipes.find((entry) => entry.id === payload.recipeId);
        if (!recipe) return;
        scheduleRecipeOnDay(recipe, date, existing);
      } catch (error) {
        console.warn('[PlanScreen] Drop failed', error);
      }
    };

    const smallSelectStyle: React.CSSProperties = {
      fontSize: 10,
      fontWeight: 600,
      padding: '4px 5px',
      borderRadius: 7,
      border: '1px solid #d5ddcf',
      background: '#fff',
      color: '#204938',
      fontFamily: 'inherit',
      cursor: 'pointer',
      whiteSpace: 'nowrap',
    };

    return (
      <View style={[desk.page, { paddingHorizontal: compact ? 22 : 36, paddingVertical: compact ? 18 : 26 }]}>
        <View style={[desk.inner, { gap: compact ? 14 : 18 }]}>
          <View style={[desk.row, { flexWrap: 'wrap' }]}>
            <Text style={[desk.title, { flexGrow: 1, fontSize: compact ? 34 : 40 }]}>{copy('Week plan', '周计划')}</Text>
            {undoState && (
              <>
                <Text numberOfLines={1} style={[desk.text, { fontSize: 13, maxWidth: 280 }]}>{undoState.label}</Text>
                <Action label={`↶ ${copy('Undo', '撤销')}`} selected onPress={() => undoState.run()} />
              </>
            )}
            <Action label="←" onPress={() => setWeek(week - 1)} />
            <Text style={desk.text}>{rangeLabel(days[0])} – {rangeLabel(days[6])}</Text>
            <Action label="→" onPress={() => setWeek(week + 1)} />
            <Action
              label={copy('Today', '今天')}
              onPress={() => {
                setWeek(0);
              }}
            />
          </View>
          <Text style={[desk.text, { fontSize: 13, lineHeight: 19 }]}>
            {copy(
              'Pick a recipe from the library, drag it onto a day or choose a date. Past meals are marked as done.',
              '从左侧食谱库挑选，拖到某一天或点选日期；已过时间的餐会标记为已完成。'
            )}
          </Text>

          <View style={{ flex: 1, minHeight: 0, minWidth: 0, flexDirection: 'row', gap: compact ? 14 : 18 }}>
            <View style={{ width: compact ? 230 : 248, flexShrink: 0, gap: 8, minHeight: 0, minWidth: 0 }}>
              <View style={[desk.row, { justifyContent: 'space-between', alignItems: 'baseline' }]}>
                <Text style={{ fontFamily: 'Georgia, serif', fontSize: compact ? 21 : 23, color: '#183e30' }}>
                  {copy('Recipes to plan', '选择食谱')}
                </Text>
                <Text style={{ color: '#6a7c6c', fontSize: 12 }}>{candidates.length}</Text>
              </View>
              <Text style={{ color: '#6a7c6c', fontSize: 12, lineHeight: 17 }}>
                {copy('Pull from your recipe library, or drag a card onto a day.', '从食谱库挑选，或把卡片拖到某一天。')}
              </Text>
              {h('input', {
                type: 'search',
                value: recipeSearch,
                onChange: (event: any) => setRecipeSearch(event.target.value),
                placeholder: copy('Search recipes…', '搜索食谱…'),
                'aria-label': copy('Search recipes', '搜索食谱'),
                style: {
                  width: '100%',
                  boxSizing: 'border-box',
                  padding: '9px 11px',
                  borderRadius: 11,
                  border: '1px solid #dde4d8',
                  background: '#fff',
                  color: '#204938',
                  fontFamily: 'inherit',
                  fontSize: 12.5,
                  outline: 'none',
                },
              })}
              <ScrollView style={{ flex: 1, minWidth: 0 }} contentContainerStyle={{ gap: 8, paddingBottom: 20 }}>
                {libraryLoading && !candidates.length && (
                  <Text style={[desk.text, { fontSize: 13 }]}>{copy('Loading your recipes…', '正在加载食谱…')}</Text>
                )}
                {!libraryLoading && !candidates.length && (
                  <View style={desk.panel}>
                    <Text style={desk.text}>
                      {libraryError
                        ? copy('Could not load your recipe library. Browse recipes on Discover.', '暂时无法加载食谱库，请到发现页浏览。')
                        : searchTerm
                          ? copy('No recipes match that search.', '没有匹配的食谱。')
                          : copy('Everything is planned. Browse recipes to add more.', '所有食谱都安排好了。去发现页添加更多食谱吧。')}
                    </Text>
                    <Action label={copy('Browse recipes', '浏览食谱')} onPress={() => tabNavigation.navigate('Discover')} />
                  </View>
                )}
                {candidates.map((candidate) => {
                  const calories = getRecipeCalories(candidate.recipe);
                  return h(
                    'div',
                    {
                      key: candidate.key,
                      draggable: true,
                      onDragStart: (event: any) =>
                        startDrag(event, { recipeId: candidate.recipe.id, addedAt: candidate.existing?.addedAt }),
                      style: {
                        background: '#fff',
                        borderRadius: 12,
                        padding: 10,
                        boxSizing: 'border-box',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                        minWidth: 0,
                        overflow: 'hidden',
                        border: '1px solid #e6eadf',
                        cursor: 'grab',
                      },
                    },
                    h(
                      'div',
                      { style: { display: 'flex', gap: 10, alignItems: 'center' } },
                      h(
                        'div',
                        {
                          style: {
                            width: 40,
                            height: 40,
                            borderRadius: 9,
                            overflow: 'hidden',
                            background: '#e7eadf',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          },
                        },
                        h(Image, {
                          source: candidate.recipe.localImage || (candidate.recipe.image ? { uri: candidate.recipe.image } : undefined),
                          style: { width: '100%', height: '100%' },
                          resizeMode: 'cover',
                        })
                      ),
                      h(
                        'div',
                        { style: { minWidth: 0, flex: 1 } },
                        h(
                          'div',
                          {
                            style: {
                              fontWeight: 600,
                              color: '#203e31',
                              fontSize: 12.5,
                              lineHeight: '17px',
                              overflowWrap: 'anywhere',
                            },
                          },
                          candidate.recipe.title
                        ),
                        h(
                          'div',
                          { style: { fontSize: 11, color: '#6a7c6c' } },
                          `${formatRecipeTime((candidate.recipe.prepTime || 0) + (candidate.recipe.cookTime || 0))}${
                            calories !== null ? ` · ${calories} kcal` : ''
                          }`
                        )
                      )
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        'aria-expanded': openDayPicker === candidate.key,
                        'aria-label': `${copy('Choose day for', '选择日期：')} ${candidate.recipe.title}`,
                        onClick: (event: any) => {
                          event.stopPropagation();
                          setOpenDayPicker(openDayPicker === candidate.key ? null : candidate.key);
                        },
                        style: {
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '6px 9px',
                          borderRadius: 10,
                          border: '1px solid #d9e2d4',
                          background: candidate.existing?.scheduledFor ? '#f1f4ea' : '#faf9f4',
                          color: '#204938',
                          fontFamily: 'inherit',
                          fontSize: 11.5,
                          fontWeight: 600,
                          cursor: 'pointer',
                        },
                      },
                      h(
                        'span',
                        null,
                        candidate.existing?.scheduledFor
                          ? `${copy('Planned', '已安排')} · ${new Date(candidate.existing.scheduledFor).toLocaleDateString(locale, { weekday: 'short', day: 'numeric' })}`
                          : copy('Plan a day', '选择日期')
                      ),
                      h('span', { 'aria-hidden': true, style: { fontSize: 10, opacity: 0.6 } }, openDayPicker === candidate.key ? '▲' : '▼')
                    ),
                    renderDayChoices(candidate.key, candidate.recipe, candidate.existing)
                  );
                })}
              </ScrollView>
            </View>

            <View
              style={{
                flex: 1,
                minWidth: 0,
                minHeight: 0,
                flexDirection: 'row',
                gap: 6,
                overflowX: 'auto',
                overflowY: 'hidden',
                paddingBottom: 4,
              } as any}
            >
              {days.map((date, dayIndex) => {
                const meals = mealsByDay[dayIndex];
                const isToday = sameDay(today.getTime(), date);
                return h(
                  'div',
                  {
                    key: dayIndex,
                    'data-day': dayIndex,
                    onDragOver: (event: any) => {
                      event.preventDefault();
                      if (dragOverDay !== dayIndex) setDragOverDay(dayIndex);
                    },
                    onDragLeave: (event: any) => {
                      if (!event.currentTarget.contains(event.relatedTarget)) setDragOverDay(null);
                    },
                    onDrop: (event: any) => handleDropOnDay(event, date),
                    style: {
                      flex: 1,
                      minWidth: 0,
                      minHeight: 0,
                      maxHeight: '100%',
                      boxSizing: 'border-box',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      padding: 8,
                      borderRadius: 14,
                      overflow: 'hidden',
                      background: dragOverDay === dayIndex ? '#e3eed8' : isToday ? '#eef0e6' : '#ffffff',
                      border: dragOverDay === dayIndex ? '2px solid #417550' : '1px solid #e5e8df',
                    },
                  },
                  h(
                    'div',
                    { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' } },
                    h(
                      'span',
                      { style: { fontSize: 10.5, color: '#58695d', textTransform: 'uppercase', letterSpacing: 0.8 } },
                      date.toLocaleDateString(locale, { weekday: 'short' })
                    ),
                    h(
                      'span',
                      { style: { fontFamily: 'Georgia, serif', fontSize: 18, color: '#183e30' } },
                      String(date.getDate())
                    )
                  ),
                  h(
                    'div',
                    {
                      style: {
                        flex: 1,
                        minHeight: 40,
                        overflowY: 'auto',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                        paddingBottom: 2,
                      },
                    },
                    meals.length
                      ? meals.map((item) => {
                          const pickerKey = `meal-${item.recipe.id}-${item.addedAt}`;
                          const isDone = !!item.scheduledFor && item.scheduledFor < Date.now();
                          return h(
                            'div',
                            {
                              key: `${item.recipe.id}-${item.addedAt}`,
                              draggable: true,
                              onDragStart: (event: any) =>
                                startDrag(event, { recipeId: item.recipe.id, addedAt: item.addedAt }),
                              style: {
                                background: isDone ? '#f1f4ec' : '#f5f7f0',
                                borderRadius: 10,
                                padding: 8,
                                boxSizing: 'border-box',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 4,
                                minWidth: 0,
                                overflow: 'hidden',
                                border: '1px solid #e1e7da',
                                opacity: isDone ? 0.78 : 1,
                                cursor: 'grab',
                              },
                            },
                            h(
                              'div',
                              {
                                role: 'button',
                                tabIndex: 0,
                                'aria-label': `${copy('Open recipe', '打开食谱')}: ${item.recipe.title}`,
                                style: {
                                  fontSize: 11.5,
                                  fontWeight: 600,
                                  color: '#203e31',
                                  lineHeight: '15px',
                                  overflowWrap: 'anywhere',
                                  display: '-webkit-box',
                                  WebkitBoxOrient: 'vertical',
                                  WebkitLineClamp: 3,
                                  overflow: 'hidden',
                                  cursor: 'pointer',
                                  textDecoration: isDone ? 'line-through' : 'none',
                                },
                                onClick: () => handleRecipePress(item.recipe),
                                onKeyDown: (event: any) => {
                                  if (event.key === 'Enter' || event.key === ' ') {
                                    event.preventDefault();
                                    handleRecipePress(item.recipe);
                                  }
                                },
                                title: item.recipe.title,
                              },
                              item.recipe.title
                            ),
                            h(
                              'div',
                              { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 } },
                              h(
                                'span',
                                { style: { fontSize: 10, color: '#6a7c6c', whiteSpace: 'nowrap' } },
                                new Date(item.scheduledFor!).toLocaleTimeString(locale, {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              ),
                              isDone
                                ? h(
                                    'span',
                                    {
                                      style: {
                                        fontSize: 9,
                                        fontWeight: 700,
                                        letterSpacing: 0.3,
                                        textTransform: 'uppercase',
                                        padding: '2px 5px',
                                        borderRadius: 999,
                                        background: '#dfeee0',
                                        color: '#2c6b47',
                                        whiteSpace: 'nowrap',
                                      },
                                    },
                                    copy('Done', '已完成')
                                  )
                                : null
                            ),
                            h(
                              'div',
                              { style: { display: 'flex', gap: 3, alignItems: 'center', flexWrap: 'nowrap' } },
                              h(
                                'button',
                                {
                                  type: 'button',
                                  'aria-expanded': openDayPicker === pickerKey,
                                  onClick: (event: any) => {
                                    event.stopPropagation();
                                    setOpenDayPicker(openDayPicker === pickerKey ? null : pickerKey);
                                  },
                                  style: { ...smallSelectStyle, flex: '1 1 0', minWidth: 0, padding: '4px 2px', textAlign: 'center' },
                                },
                                copy('Move', '改期')
                              ),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  onClick: () => handlePlayPress(item.recipe),
                                  style: { ...smallSelectStyle, flex: '1 1 0', minWidth: 0, padding: '4px 2px', textAlign: 'center', background: '#e9ede3', border: 0 },
                                },
                                copy('Cook', '烹饪')
                              ),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  'aria-label': `${copy('Remove', '移除')} ${item.recipe.title}`,
                                  title: copy('Remove', '移除'),
                                  onClick: () => removeMeal(item),
                                  style: {
                                    flexShrink: 0,
                                    width: 20,
                                    height: 20,
                                    padding: 0,
                                    borderRadius: 10,
                                    border: 0,
                                    background: '#f4e6df',
                                    color: '#8a422c',
                                    fontFamily: 'inherit',
                                    fontSize: 12,
                                    fontWeight: 700,
                                    lineHeight: '16px',
                                    cursor: 'pointer',
                                  },
                                },
                                '×'
                              )
                            ),
                            renderDayChoices(pickerKey, item.recipe, item, true)
                          );
                        })
                      : h(
                          'div',
                          { style: { fontSize: 11, color: '#8a9a8c', padding: '10px 2px', lineHeight: '15px' } },
                          copy('Drop a recipe here', '把食谱拖到这里')
                        )
                  )
                );
              })}
            </View>
          </View>
        </View>
      </View>
    );
  }

  // Mobile browsers do not consistently report negative overscroll. Keep both
  // halves of the planner reachable even when the list fits on one screen.
  if (Platform.OS === 'web') {
    const periods = [
      { mode: 'upcoming', label: copy('Upcoming', '接下来'), count: upcomingItems.length },
      { mode: 'past', label: copy('Past', '过去'), count: pastItems.length },
    ] as const;
    return (
      <BlurScreenWrapper title={copy('Meal plan', '餐食计划')}>
        <View style={[styles.periods, { marginTop: headerHeight + 14 }]} accessibilityRole="tablist">
          {periods.map(({ mode, label, count }) => {
            const active = mode === viewMode;
            return (
              <TouchableOpacity
                key={mode}
                accessibilityRole="tab"
                aria-selected={active}
                disabled={mode === 'past' && !count}
                style={[styles.period, active && { backgroundColor: '#204938' }]}
                onPress={() => {
                  closeAllSwipeables();
                  setViewMode(mode);
                }}
              >
                <Text style={{ color: active ? 'white' : '#355142', fontWeight: '600' }}>
                  {label} · {count}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <FlatList
          key={viewMode}
          data={displayItems}
          keyExtractor={item => item.recipe.id + '-' + item.addedAt}
          renderItem={renderItem}
          ListEmptyComponent={renderEmptyState}
          onScrollBeginDrag={() => closeAllSwipeables()}
          contentContainerStyle={[styles.listContent, { paddingBottom: tabBarHeight + 16 }]}
        />
      </BlurScreenWrapper>
    );
  }

  return (
    <BlurScreenWrapper title={t('navigation.tabs.queue')}>
      {/* Top indicator - shows when pulling down in Upcoming view (only if there are past items) */}
      {viewMode === 'upcoming' && !isTransitioning && canSwitchToPast && (
        <Animated.View style={[styles.topIndicator, { top: headerHeight + Spacing.md }, topIndicatorStyle]}>
          <BlurView intensity={60} tint="light" style={styles.indicatorBlur}>
            <View style={styles.indicatorContent}>
              <Text style={styles.indicatorText}>{t('queue.past')}</Text>
            </View>
          </BlurView>
        </Animated.View>
      )}

      {/* Bottom indicator - shows when pulling up in Past view */}
      {viewMode === 'past' && !isTransitioning && (
        <Animated.View style={[styles.bottomIndicator, { bottom: tabBarHeight + Spacing.md }, bottomIndicatorStyle]}>
          <BlurView intensity={60} tint="light" style={styles.indicatorBlur}>
            <View style={styles.indicatorContent}>
              <Text style={styles.indicatorText}>{t('queue.upcoming')}</Text>
            </View>
          </BlurView>
        </Animated.View>
      )}

      <Animated.FlatList
        key={viewMode}
        ref={listRef}
        data={displayItems}
        keyExtractor={(item) => `${item.recipe.id}-${item.addedAt}`}
        renderItem={renderItem}
        ListEmptyComponent={renderEmptyState}
        scrollEnabled={true}
        bounces={viewMode === 'past' || canSwitchToPast}
        alwaysBounceVertical={viewMode === 'past' || canSwitchToPast}
        onScroll={scrollHandler}
        onScrollEndDrag={handleScrollEnd}
        onMomentumScrollEnd={handleScrollEnd}
        scrollEventThrottle={16}
        onScrollBeginDrag={() => closeAllSwipeables()}
        onContentSizeChange={handleContentSizeChange}
        style={listAnimatedStyle}
        contentContainerStyle={[
          styles.listContent,
          { paddingTop: headerHeight, paddingBottom: tabBarHeight },
          displayItems.length === 0 && styles.emptyListContent,
        ]}
      />
    </BlurScreenWrapper>
  );
}

const styles = StyleSheet.create({
  periods: {
    flexDirection: 'row',
    backgroundColor: '#e9ede3',
    marginHorizontal: 16,
    marginBottom: 6,
    padding: 4,
    borderRadius: 26,
  },
  period: {
    flex: 1,
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 22,
  },
  listContent: {
    flexGrow: 1,
  },
  emptyListContent: {
    flex: 1,
    paddingHorizontal: Spacing.md,
  },
  topIndicator: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 10,
  },
  bottomIndicator: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 10,
  },
  indicatorBlur: {
    borderRadius: BorderRadius.round,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(0, 0, 0, 0.1)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 4,
  },
  indicatorContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.md,
    gap: Spacing.xs,
    backgroundColor: 'rgba(255, 255, 255, 0.75)',
  },
  indicatorText: {
    ...Typography.callout,
    fontWeight: '600',
    color: Colors.text,
  },
  deleteActionContainer: {
    width: 80,
  },
  deleteAction: {
    flex: 1,
    backgroundColor: '#FF3B30',
    justifyContent: 'center',
    alignItems: 'center',
  },
  rowContainer: {
    backgroundColor: Platform.OS === 'web' ? '#faf9f4' : Colors.background,
    position: 'relative',
  },
  recipeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: Spacing.lg,
    paddingHorizontal: Spacing.md,
  },
  recipeRowPast: {
    opacity: Platform.OS === 'web' ? 1 : 0.6,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: Colors.border,
    marginHorizontal: Spacing.md,
  },
  recipeImage: {
    width: IMAGE_SIZE,
    height: IMAGE_SIZE,
    borderRadius: BorderRadius.lg,
    borderCurve: 'continuous',
    marginRight: Spacing.md,
  },
  recipeInfo: {
    flex: 1,
    minWidth: 0,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: Spacing.xs,
  },
  addedTime: {
    ...Typography.footnote,
    color: Platform.OS === 'web' ? '#53675a' : '#8E8E93',
  },
  doneBadge: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: BorderRadius.round,
    backgroundColor: '#E3F1E4',
    color: '#216A45',
    overflow: 'hidden',
  },
  recipeTitle: {
    ...Typography.body,
    fontWeight: '500',
    color: Colors.text,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    marginTop: Spacing.xs,
  },
  playButton: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 32,
    backgroundColor: '#E5E5EA',
    paddingHorizontal: Spacing.sm + 2,
    paddingVertical: Spacing.xs + 2,
    borderRadius: BorderRadius.round,
    gap: 4,
  },
  playButtonText: {
    ...Typography.footnote,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  playIcon: {
    width: 0,
    height: 0,
    borderLeftWidth: 8,
    borderTopWidth: 5,
    borderBottomWidth: 5,
    borderLeftColor: Colors.text,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
  },
  ellipsisButton: {
    padding: Spacing.xs,
  },
  ellipsisText: {
    fontSize: 18,
    color: '#CFCFCF',
    letterSpacing: 2,
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.xl,
    marginTop: -Spacing.xl * 2,
  },
  emptyEmojiLarge: {
    fontSize: 56,
    marginBottom: Spacing.md,
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: Spacing.xs,
  },
  emptySubtitle: {
    ...Typography.callout,
    color: '#AEAEB2',
    textAlign: 'center',
    marginBottom: Spacing.lg,
  },
  discoverButton: {
    backgroundColor: Colors.text,
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.sm + 4,
    borderRadius: BorderRadius.round,
  },
  discoverButtonText: {
    ...Typography.body,
    fontWeight: '600',
    color: Colors.surface,
  },
});

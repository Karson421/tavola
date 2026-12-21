import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  Dimensions,
  ActivityIndicator,
  type ImageSourcePropType,
} from 'react-native';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { Colors, Spacing, BorderRadius, Typography } from '../constants';
import { BlurScreenWrapper, useBlurHeaderHeight } from '../components/BlurScreenWrapper';
import { RecipeImage } from '../components/RecipeImage';
import { recipeCover } from '../data/homePageData';
import type { RootStackParamList, Recipe } from '../types';
import {buildApiUrl} from '../config/api';
import {getAuthTokenAsync} from '../services/session';
import { getLocalFavorites } from '../services/localFavorites';
import { recipes as allRecipes } from '../data/recipes';
import { isAIRecipeId, getLocalAIRecipe } from '../services/localAIRecipes';

const { width } = Dimensions.get('window');

const GRID_PADDING = Spacing.md;
const GRID_GAP = Spacing.sm;
const CARD_WIDTH = Math.min(300,(width - GRID_PADDING * 2 - GRID_GAP) / 2);
const CARD_HEIGHT = CARD_WIDTH * 1.4;

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

function formatTime(minutes: number): string {
  if (minutes >= 1440) return `${Math.floor(minutes / 1440)}d`;
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h${minutes > 120 ? '+' : ''}`;
  return `${minutes}m`;
}

interface GridRecipeCardProps {
  recipe: Recipe;
  onPress: () => void;
}

function GridRecipeCard({ recipe, onPress }: GridRecipeCardProps) {
  const imageSource = recipeCover(recipe);
  const totalTime = (recipe.prepTime || 0) + (recipe.cookTime || 0);

  return (
    <TouchableOpacity
      style={styles.card}
      onPress={onPress}
      activeOpacity={0.9}
      accessibilityRole="button"
      accessibilityLabel={recipe.title}
    >
      <RecipeImage source={imageSource} style={styles.cardImage} placeholderStyle={styles.cardImage} />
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

// Local image map for favorites display
const localImages: Record<string, ImageSourcePropType> = {
  '40': require('../../assets/generated/40.png'),
  '42': require('../../assets/generated/42.png'),
  '44': require('../../assets/generated/44.png'),
  '49': require('../../assets/generated/49.png'),
  '54': require('../../assets/generated/54.png'),
  '56': require('../../assets/generated/56.png'),
  '66': require('../../assets/generated/66.png'),
  '76': require('../../assets/generated/76.png'),
  '104': require('../../assets/generated/104.png'),
  '116': require('../../assets/generated/116.png'),
  '129': require('../../assets/generated/129.png'),
  '142': require('../../assets/generated/142.png'),
  '153': require('../../assets/generated/153.png'),
  '155': require('../../assets/generated/155.png'),
  '167': require('../../assets/generated/167.png'),
  '168': require('../../assets/generated/168.png'),
  '192': require('../../assets/generated/192.png'),
  '198': require('../../assets/generated/198.png'),
  '200': require('../../assets/generated/200.png'),
  '203': require('../../assets/generated/203.png'),
  '211': require('../../assets/generated/211.png'),
  '230': require('../../assets/generated/230.png'),
  '246': require('../../assets/generated/246.png'),
  '271': require('../../assets/generated/271.png'),
  '278': require('../../assets/generated/278.png'),
  '314': require('../../assets/generated/314.png'),
  '334': require('../../assets/generated/334.png'),
  '414': require('../../assets/generated/414.png'),
  '512': require('../../assets/generated/512.png'),
  '542': require('../../assets/generated/542.png'),
  '550': require('../../assets/generated/550.png'),
  '552': require('../../assets/generated/552.png'),
  '4859': require('../../assets/generated/4859.png'),
  '9371': require('../../assets/generated/9371.png'),
  '12027': require('../../assets/generated/12027.png'),
  '16397': require('../../assets/generated/16397.png'),
  '17300': require('../../assets/generated/17300.png'),
  '23495': require('../../assets/generated/23495.png'),
  '24568': require('../../assets/generated/24568.png'),
  '28814': require('../../assets/generated/28814.png'),
  '29879': require('../../assets/generated/29879.png'),
};

export function FavoritesScreen() {
  const { t } = useTranslation();
  const navigation = useNavigation<NavigationProp>();
  const headerHeight = useBlurHeaderHeight();
  const insets = useSafeAreaInsets();
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  // Load favorites when screen comes into focus
  useFocusEffect(
    useCallback(() => {
      void loadFavorites();
    }, [])
  );

  const loadFavorites = async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const local = await getLocalFavorites();
      const token = await getAuthTokenAsync();
      const remote = await fetch(buildApiUrl('/api/favorites'), {
        headers: token ? { Authorization: 'Bearer '+token } : {}
      }).then(r=>r.ok?r.json():null).catch(()=>null);
      const saved: string[] = (remote?.data || []).map((row:{id:string})=>
        row.id.startsWith('00000000-0000-4000-8000-') ? String(Number(row.id.slice(-12))) : row.id);
      const favoriteIds = [...new Set([...saved,...local])];
      // Convert IDs to full Recipe objects with local images if available
      const favoriteRecipes = await Promise.all(
        favoriteIds.map(async (id) => {
          // Check if it's an AI recipe
          if (isAIRecipeId(id)) {
            const aiRecipe = await getLocalAIRecipe(id);
            return aiRecipe;
          }
          // Regular recipe from allRecipes
          let recipe = allRecipes.find((r) => r.id === id);
          if (!recipe && process.env.EXPO_OS === 'web' && /^\d+$/.test(id)) {
            const response = await fetch('/catalogue/' + Number(id)%64 + '.json');
            if (response.ok) recipe = (await response.json() as Recipe[]).find(row => row.id === id);
          }
          if (!recipe) return null;
          // Add local image if available
          const localImage = localImages[id];
          return localImage ? { ...recipe, localImage } : recipe;
        })
      );
      setRecipes(favoriteRecipes.filter((r): r is Recipe => r !== null));
    } catch (error) {
      console.error('Failed to load favorites:', error);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  };

  const handleRecipePress = (recipe: Recipe) => {
    // AI recipes should open in AIRecipeDetail (fullscreen modal)
    if (isAIRecipeId(recipe.id)) {
      navigation.navigate('AIRecipeDetail', { recipe });
    } else {
      navigation.navigate('RecipeDetail', { recipe });
    }
  };

  return (
    <BlurScreenWrapper
      title={t('profile.favorites.title', { defaultValue: t('profile.quickCards.favorites') })}
      showBackButton
      backButtonColor={Colors.text}
    >
      <FlatList
        data={recipes}
        keyExtractor={(item) => item.id}
        numColumns={2}
        contentContainerStyle={[
          styles.gridContainer,
          {width:"100%",maxWidth:660,alignSelf:"center"},
          { paddingTop: headerHeight + Spacing.md, paddingBottom: insets.bottom + Spacing.md },
        ]}
        columnWrapperStyle={styles.row}
        renderItem={({ item }) => (
          <GridRecipeCard
            recipe={item}
            onPress={() => handleRecipePress(item)}
          />
        )}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            {loading ? (
              <ActivityIndicator size="large" color={Colors.primary} />
            ) : loadError ? (
              <>
                <Text style={styles.emptyTitle}>{t('error')}</Text>
                <Text style={styles.emptyText}>
                  {t('profile.fetchError')}
                </Text>
                <TouchableOpacity style={styles.emptyButton} onPress={() => void loadFavorites()} accessibilityRole="button">
                  <Text style={styles.emptyButtonText}>{t('retry')}</Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <Text style={styles.emptyEmoji}>♡</Text>
                <Text style={styles.emptyTitle}>
                  {t('profile.favorites.empty', { defaultValue: 'No favorite recipes yet' })}
                </Text>
                <Text style={styles.emptyText}>
                  {t('profile.favorites.emptyHint', { defaultValue: 'Tap the heart on any recipe to save it here.' })}
                </Text>
                <TouchableOpacity
                  style={styles.emptyButton}
                  onPress={() => navigation.navigate('MainTabs', { screen: 'Discover' } as never)}
                  accessibilityRole="button"
                >
                  <Text style={styles.emptyButtonText}>{t('browseRecipes')}</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        }
      />
    </BlurScreenWrapper>
  );
}

const styles = StyleSheet.create({
  gridContainer: {
    paddingHorizontal: GRID_PADDING,
  },
  row: {
    justifyContent: 'space-between',
    marginBottom: GRID_GAP,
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
  cardGradient: {
    ...StyleSheet.absoluteFillObject,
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
  cardInnerBorder: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: BorderRadius.lg,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: Spacing.xl * 2,
  },
  emptyText: {
    ...Typography.subhead,
    color: Colors.textSecondary,
    textAlign: 'center',
    paddingHorizontal: Spacing.lg,
  },
  emptyEmoji: {
    fontSize: 40,
    color: Colors.textSecondary,
    marginBottom: Spacing.xs,
  },
  emptyTitle: {
    ...Typography.title1,
    color: Colors.text,
    marginBottom: Spacing.xs,
    textAlign: 'center',
  },
  emptyButton: {
    marginTop: Spacing.md,
    minHeight: 44,
    paddingHorizontal: Spacing.lg,
    borderRadius: BorderRadius.round,
    backgroundColor: Colors.text,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyButtonText: {
    ...Typography.subhead,
    fontWeight: '600',
    color: Colors.surface,
  },
});

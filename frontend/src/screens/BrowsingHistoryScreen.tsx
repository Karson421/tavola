import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  FlatList,
  Image,
  TouchableOpacity,
  StyleSheet,
  Dimensions,
} from 'react-native';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { useTranslation } from 'react-i18next';
import { Colors, Spacing, BorderRadius, Typography } from '../constants';
import { BlurScreenWrapper, useBlurHeaderHeight } from '../components/BlurScreenWrapper';
import type { RootStackParamList, Recipe } from '../types';
import { getRecentlyViewedLocal } from '../services/localRecentRecipes';
import { isAIRecipeId } from '../services/localAIRecipes';

const { width } = Dimensions.get('window');

const GRID_PADDING = Spacing.md;
const GRID_GAP = Spacing.sm;
const CARD_WIDTH = (width - GRID_PADDING * 2 - GRID_GAP) / 2;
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
    <TouchableOpacity style={styles.card} onPress={onPress} activeOpacity={0.9}>
      <Image source={imageSource} style={styles.cardImage} />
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

export function BrowsingHistoryScreen() {
  const { t } = useTranslation();
  const navigation = useNavigation<NavigationProp>();
  const headerHeight = useBlurHeaderHeight();
  const insets = useSafeAreaInsets();
  const [recipes, setRecipes] = useState<Recipe[]>([]);

  // Load browsing history when screen comes into focus
  useFocusEffect(
    useCallback(() => {
      loadHistory();
    }, [])
  );

  const loadHistory = async () => {
    try {
      const recentRecipes = await getRecentlyViewedLocal();
      setRecipes(recentRecipes);
    } catch (error) {
      console.error('Failed to load browsing history:', error);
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
      title={t('profile.quickCards.history', { defaultValue: 'History' })}
      showBackButton
      backButtonColor={Colors.text}
    >
      <FlatList
        data={recipes}
        keyExtractor={(item) => item.id}
        numColumns={2}
        contentContainerStyle={[
          styles.gridContainer,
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
            <Text style={styles.emptyText}>
              {t('history.empty', { defaultValue: 'No browsing history yet' })}
            </Text>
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
  },
});
import { recipeCover } from '../data/homePageData';

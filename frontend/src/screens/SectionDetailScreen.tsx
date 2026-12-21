import React, { useCallback, useRef } from 'react';
import {
  View,
  Text,
  FlatList,
  Image,
  TouchableOpacity,
  StyleSheet,
  useWindowDimensions,
  Platform,
  Alert,
} from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import { Colors, Spacing, BorderRadius, Typography } from '../constants';
import { BlurScreenWrapper, useBlurHeaderHeight } from '../components/BlurScreenWrapper';
import { RecipeImage } from '../components/RecipeImage';
import { recipeCover } from '../data/homePageData';
import { formatCalories } from '../utils/recipeDisplay';
import type { RootStackParamList, Recipe } from '../types';
import { getImportedRecipeAsRecipe } from '../services/api/recipeApi';

const GRID_PADDING = Spacing.md;
const GRID_GAP = Spacing.sm;
const DESKTOP_GRID_GAP = 22;

// Remember browsing offset per section so returning from a recipe restores the position.
const sectionScrollOffsets = new Map<string, number>();

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;
type SectionDetailRouteProp = RouteProp<RootStackParamList, 'SectionDetail'>;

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
  const viewport = useWindowDimensions();
  const imageSource = recipeCover(recipe);
  const totalTime = (recipe.prepTime || 0) + (recipe.cookTime || 0);
  const calories = formatCalories(recipe);

  if (Platform.OS === 'web' && viewport.width >= 900) {
    return <TouchableOpacity onPress={onPress} accessibilityRole="button" accessibilityLabel={recipe.title} style={{gap:9}}>
      <View style={{width:'100%',aspectRatio:1/0.68,borderRadius:14,overflow:'hidden',backgroundColor:'#eeeade'}}>
        <RecipeImage source={imageSource} style={{width:'100%',height:'100%'}} placeholderStyle={{width:'100%',height:'100%'}}/>
      </View>
      <Text numberOfLines={2} style={{fontSize:18,lineHeight:23,fontWeight:'600',color:'#203e31',minHeight:46}}>{recipe.title}</Text>
      <Text style={{color:'#58695d'}}>{formatTime(totalTime)}{calories ? `   ·   ${calories}` : ''}</Text>
    </TouchableOpacity>
  }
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

export function SectionDetailScreen() {
  const { width } = useWindowDimensions();
  const desktop = Platform.OS === 'web' && width >= 900;
  const columns = desktop ? (width >= 1180 ? 4 : 3) : 2;
  const gap = desktop ? DESKTOP_GRID_GAP : GRID_GAP;
  const available = desktop ? Math.min(width - 88, 1160) : width - GRID_PADDING * 2;
  const cardWidth = (available - gap * (columns - 1)) / columns;
  const navigation = useNavigation<NavigationProp>();
  const route = useRoute<SectionDetailRouteProp>();
  const headerHeight = useBlurHeaderHeight();
  const listRef = useRef<FlatList<Recipe>>(null);

  const { title, recipes, source } = route.params;
  const scrollKey = source === 'imported' ? `imported:${title}` : title;

  useFocusEffect(
    useCallback(() => {
      const savedY = sectionScrollOffsets.get(scrollKey) || 0;
      if (savedY <= 0) return;
      const timer = setTimeout(() => {
        listRef.current?.scrollToOffset({ offset: savedY, animated: false });
      }, 0);
      return () => clearTimeout(timer);
    }, [scrollKey, columns])
  );

  const handleRecipePress = async (recipe: Recipe) => {
    if (source === 'imported') {
      try {
        const fullRecipe = await getImportedRecipeAsRecipe(recipe.id);
        navigation.navigate('RecipeDetail', { recipe: fullRecipe });
        return;
      } catch (error) {
        console.warn('Failed to fetch imported recipe detail', error);
        Alert.alert(
          'Could not open this recipe',
          'Check your connection and try again, or pull back and retry in a moment.'
        );
        return;
      }
    }
    navigation.navigate('RecipeDetail', { recipe });
  };

  return (
    <BlurScreenWrapper title={title} showBackButton backButtonColor={Colors.text}>
      <FlatList
        ref={listRef}
        style={desktop ? {backgroundColor:'#faf9f4'} : undefined}
        data={recipes}
        keyExtractor={(item) => item.id}
        key={`${columns}-${gap}`}
        numColumns={columns}
        contentContainerStyle={[
          styles.gridContainer,
          desktop && { width: available + 88, alignSelf: 'center', paddingHorizontal: 44, gap },
          { paddingTop: headerHeight + Spacing.md },
        ]}
        columnWrapperStyle={[styles.row, { gap }]}
        onScroll={(event) => {
          sectionScrollOffsets.set(scrollKey, event.nativeEvent.contentOffset.y);
        }}
        scrollEventThrottle={16}
        renderItem={({ item }) => (
          <View style={{width:cardWidth}}>
          <GridRecipeCard
            recipe={item}
            onPress={() => {
              void handleRecipePress(item);
            }}
          />
          </View>
        )}
        ListEmptyComponent={
          <View style={{ alignItems: 'center', paddingVertical: Spacing.xl, gap: Spacing.sm }}>
            <Text style={{ ...Typography.subhead, color: Colors.textSecondary }}>No recipes here yet.</Text>
          </View>
        }
        showsVerticalScrollIndicator={false}
      />
    </BlurScreenWrapper>
  );
}

const styles = StyleSheet.create({
  gridContainer: {
    paddingHorizontal: GRID_PADDING,
    paddingBottom: Spacing.xl,
    gap: GRID_GAP,
  },
  row: {
    gap: GRID_GAP,
  },
  card: {
    width: '100%',
    aspectRatio: 1 / 1.4,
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
});

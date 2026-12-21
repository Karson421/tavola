/**
 * Homepage Data for Development Mode
 *
 * This file provides hardcoded recipe data with AI-generated local images
 * for use in development mode. When DEV_MODE is enabled, the homepage
 * displays these recipes instead of fetching from the backend API.
 *
 * All 41 images are Gemini AI generated and stored in assets/generated/
 */

import { Platform, type ImageSourcePropType } from 'react-native';
import { recipes } from './recipes';
import type { Recipe } from '../types';

// Local image map for AI-generated images (41 total)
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

// Extended recipe type with local image support
export interface HomePageRecipe extends Omit<Recipe, 'image'> {
  image: string;
  localImage?: ImageSourcePropType;
}

// Generate a consistent rating based on recipe id
function generateRating(id: string): number {
  const hash = id.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
  return 3.5 + (hash % 15) / 10; // Range: 3.5 - 4.9
}

// Helper to get recipe with local image
function getHomePageRecipe(id: string): HomePageRecipe | null {
  const recipe = recipes.find((r) => r.id === id);
  if (!recipe || !localImages[id]) return null;
  return {
    ...recipe,
    localImage: localImages[id],
    rating: generateRating(id),
  };
}

// Featured recipe (Editor's Pick) - uses ID 44
export const featuredRecipe = getHomePageRecipe('44')!;

// Section data interface
export interface HomePageSection {
  title: string;
  data: HomePageRecipe[];
}

// ============================================================
// DEV MODE: Hardcoded recipe sections with AI-generated images
// Total: 40 recipes (excluding featured) split into 3 sections
// ============================================================

// For You section (13 recipes)
const forYouIds = [
  '40', '42', '49', '54', '56', '66', '76',
  '104', '116', '129', '142', '153', '155',
];

// Quick & Easy section (13 recipes)
const quickEasyIds = [
  '167', '168', '192', '198', '200', '203', '211',
  '230', '246', '271', '278', '314', '334',
];

// Popular This Week section (14 recipes)
const popularIds = [
  '414', '512', '542', '550', '552',
  '4859', '9371', '12027', '16397', '17300',
  '23495', '24568', '28814', '29879',
];

// Dev mode sections - matches production section titles
export const devModeSections: HomePageSection[] = [
  {
    title: 'For You',
    data: forYouIds.map(getHomePageRecipe).filter((r): r is HomePageRecipe => r !== null),
  },
  {
    title: 'Quick & Easy',
    data: quickEasyIds.map(getHomePageRecipe).filter((r): r is HomePageRecipe => r !== null),
  },
  {
    title: 'Popular This Week',
    data: popularIds.map(getHomePageRecipe).filter((r): r is HomePageRecipe => r !== null),
  },
];

// Export all recipe IDs that have local images (for reference)
export const localImageRecipeIds = Object.keys(localImages);

// LocalPreview.cs embeds the numeric catalogue ID in the last 12 UUID digits.
// Resolve at render time so cached API rows also work without changing their IDs.
export function recipeCover(recipe: Pick<Recipe, 'id' | 'image' | 'localImage'>, width: 480 | 960 = 480) {
  const match = /^00000000-0000-4000-8000-(\d{12})$/.exec(recipe.id);
  const id = match ? String(Number(match[1])) : recipe.id;
  if (Platform.OS === 'web' && localImageRecipeIds.includes(id) && (!match || !recipe.image)) {
    return { uri: `/recipe-covers/${id}-${width}.webp` };
  }
  return recipe.localImage || (recipe.image ? { uri: recipe.image } : undefined);
}

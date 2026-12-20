import { buildApiUrlWithQuery } from '../../config/api';
import { getAuthTokenAsync } from '../session';
import { getApiLocale } from '../../i18n';
import type { Recipe } from '../../types';

export const QUICK_RECIPES_ENDPOINT = '/api/recipes/quick';
const DEFAULT_LIMIT = 20;

type ApiResponse<T> = {
  success: boolean;
  data?: T;
  message?: string;
  errors?: string[];
};

interface RecipeResponseDto {
  id: string;
  title: string;
  description?: string;
  servings?: number;
  totalTime?: number;
  difficulty?: number;
  totalCalories?: number;
  isFavorite: boolean;
  imageUri?: string;
  createdAt: string;
  updatedAt: string;
  ingredients: Array<{
    name: string;
    quantity: number;
    unit: string;
  }>;
  steps: Array<{
    stepNumber: number;
    description: string;
    stepMinutes?: number;
  }>;
}

export type GetQuickRecipesParams = {
  limit?: number;
  token?: string;
  excludeIds?: string[];
  signal?: AbortSignal;
};

function buildHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  return headers;
}

function mapRecipeDto(dto: RecipeResponseDto): Recipe {
  const difficulty = Math.min(Math.max(dto.difficulty ?? 3, 1), 5) as Recipe['difficulty'];
  return {
    id: dto.id,
    title: dto.title,
    image: dto.imageUri || '',
    difficulty,
    prepTime: 0,
    cookTime: dto.totalTime || 0,
    calories: dto.totalCalories ? Number(dto.totalCalories) : 0,
    ingredients: dto.ingredients.map((ingredient) => ({
      name: ingredient.name,
      quantity: ingredient.quantity,
      unit: ingredient.unit,
    })),
    steps: dto.steps
      .sort((a, b) => a.stepNumber - b.stepNumber)
      .map((step) => step.description),
  };
}

export async function getQuickRecipes(
  params: GetQuickRecipesParams = {}
): Promise<Recipe[]> {
  const { limit, token, signal, excludeIds } = params;
  const effectiveToken = token || await getAuthTokenAsync();
  const uniqueIds = excludeIds
    ? Array.from(new Set(excludeIds.filter(Boolean)))
    : [];
  const url = buildApiUrlWithQuery(QUICK_RECIPES_ENDPOINT, {
    limit: typeof limit === 'number' ? limit : DEFAULT_LIMIT,
    excludeIds: uniqueIds.length > 0 ? uniqueIds.join(',') : undefined,
    // 添加语言参数
    locale: getApiLocale(),
  });

  const response = await fetch(url, {
    method: 'GET',
    headers: buildHeaders(effectiveToken),
    signal,
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(`取得快速食譜失敗: ${errorText || `HTTP ${response.status}`}`);
  }

  const json = (await response.json().catch(() => null)) as
    | ApiResponse<RecipeResponseDto[]>
    | RecipeResponseDto[]
    | null;

  if (json && !Array.isArray(json) && 'data' in json) {
    if (json.data) return json.data.map(mapRecipeDto);
    if (json.message) throw new Error(json.message);
  }

  if (Array.isArray(json)) {
    return json.map(mapRecipeDto);
  }

  throw new Error('快速食譜 API 回傳格式異常');
}

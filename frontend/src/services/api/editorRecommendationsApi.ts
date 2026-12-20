import { buildApiUrl, buildApiUrlWithQuery } from '../../config/api';
import { getAuthTokenAsync } from '../session';
import { getApiLocale } from '../../i18n';
import type { Recipe } from '../../types';

export const EDITOR_RECOMMENDATION_ENDPOINT = '/api/recipes/editor-recommendation';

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
  isFavorite?: boolean;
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

function buildHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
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
    description: dto.description,
    image: dto.imageUri || '',
    difficulty,
    prepTime: 0,
    cookTime: dto.totalTime || 0,
    calories: dto.totalCalories ? Number(dto.totalCalories) : 0,
    servings: dto.servings ?? undefined,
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

export async function getEditorRecommendation(
  params: { token?: string; signal?: AbortSignal } = {}
): Promise<Recipe | null> {
  const { token, signal } = params;
  const effectiveToken = token || await getAuthTokenAsync();
  
  // 添加语言参数
  const url = buildApiUrlWithQuery(EDITOR_RECOMMENDATION_ENDPOINT, {
    locale: getApiLocale(),
  });

  const response = await fetch(url, {
    method: 'GET',
    headers: buildHeaders(effectiveToken),
    signal,
  });

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(`取得 Editor 推荐失败: ${errorText || `HTTP ${response.status}`}`);
  }

  const json = (await response.json().catch(() => null)) as
    | ApiResponse<RecipeResponseDto>
    | RecipeResponseDto
    | null;

  if (json && !Array.isArray(json) && 'data' in json) {
    if (json.data) return mapRecipeDto(json.data);
    if (json.message) throw new Error(json.message);
  }

  if (json && !Array.isArray(json) && 'id' in json) {
    return mapRecipeDto(json as RecipeResponseDto);
  }

  throw new Error('Editor 推荐 API 回传格式异常');
}

export async function setEditorRecommendation(
  recipeId: string,
  token?: string
): Promise<Recipe> {
  const effectiveToken = token || await getAuthTokenAsync();
  const response = await fetch(buildApiUrl(EDITOR_RECOMMENDATION_ENDPOINT), {
    method: 'POST',
    headers: buildHeaders(effectiveToken),
    body: JSON.stringify({ recipeId }),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(`更新 Editor 推荐失败: ${errorText || `HTTP ${response.status}`}`);
  }

  const json = (await response.json().catch(() => null)) as
    | ApiResponse<RecipeResponseDto>
    | RecipeResponseDto
    | null;

  if (json && !Array.isArray(json) && 'data' in json) {
    if (json.data) return mapRecipeDto(json.data);
    if (json.message) throw new Error(json.message);
  }

  if (json && !Array.isArray(json) && 'id' in json) {
    return mapRecipeDto(json as RecipeResponseDto);
  }

  throw new Error('Editor 推荐 API 回传格式异常');
}

import { buildApiUrlWithQuery } from '../../config/api';
import { getAuthTokenAsync } from '../session';
import { getApiLocale } from '../../i18n';
import type { Recipe } from '../../types';

/**
 * 推薦 API (GET)
 * - 預設回傳 10 筆
 * - 還沒有登入時用 DEFAULT_USER_ID（從 session 取得）
 * - 有 token 時會帶 Authorization header
 */
export const RECOMMENDATIONS_ENDPOINT = '/api/recipes/recommendations'; // 後端路由改為 recipes 子路由
const DEFAULT_LIMIT = 10;

export type GetRecommendationsParams = {
  limit?: number;
  token?: string; // 可覆寫 session 的 token
  excludeIds?: string[];
  signal?: AbortSignal;
};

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

// 統一組 headers；token 從參數或 session 取得
function buildHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`; // 後續把實際 token 代入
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

/**
 * 取得推薦食譜清單（GET）。
 * 預設回傳 10 筆，可透過 limit 調整。
 */
export async function getRecommendations(
  params: GetRecommendationsParams = {}
): Promise<Recipe[]> {
  const { limit, token, signal, excludeIds } = params;
  const effectiveToken = token || await getAuthTokenAsync();
  const uniqueIds = excludeIds
    ? Array.from(new Set(excludeIds.filter(Boolean)))
    : [];
  const url = buildApiUrlWithQuery(RECOMMENDATIONS_ENDPOINT, {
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
    throw new Error(`取得推薦失敗: ${errorText || `HTTP ${response.status}`}`);
  }

  const json = (await response.json().catch(() => null)) as
    | ApiResponse<RecipeResponseDto[]>
    | RecipeResponseDto[]
    | null;

  // 兼容包成 { success, data } 的回應
  if (json && !Array.isArray(json) && 'data' in json) {
    if (json.data) return json.data.map(mapRecipeDto);
    if (json.message) throw new Error(json.message);
  }

  // 兼容直接回傳陣列
  if (Array.isArray(json)) {
    return json.map(mapRecipeDto);
  }

  throw new Error('推薦 API 回傳格式異常');
}

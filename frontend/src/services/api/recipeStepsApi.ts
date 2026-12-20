import { buildApiUrlWithQuery } from '../../config/api';
import { getAuthToken, getUserId } from '../session';

/**
 * 取得單一食譜的步驟列表（GET）。
 * 預期回傳順序化步驟，若後端包成 { success, data } 也能兼容。
 */
export const RECIPE_STEPS_ENDPOINT = (recipeId: string) => `/api/recipes/${recipeId}/steps`; // TODO: 依後端實際路由調整

export type RecipeStep = {
  stepNumber: number;
  description: string;
  stepMinutes?: number;
};

type ApiResponse<T> = {
  success: boolean;
  data?: T;
  message?: string;
  errors?: string[];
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

export async function getRecipeSteps(params: {
  recipeId: string;
  userId?: string; // 可覆寫 session 的 userId（只有沒 token 時才會用到）
  token?: string; // 可覆寫 session 的 token
  signal?: AbortSignal;
}): Promise<RecipeStep[]> {
  const { recipeId, userId, token, signal } = params;
  const trimmedId = recipeId?.trim();
  if (!trimmedId) {
    throw new Error('recipeId 必填');
  }

  const effectiveToken = token || getAuthToken();
  const effectiveUserId = userId?.trim() || getUserId();
  // 沒有 token 時，用 userId 作為辨識（放在 query）
  const url = buildApiUrlWithQuery(RECIPE_STEPS_ENDPOINT(trimmedId), {
    userId: !effectiveToken ? effectiveUserId : undefined,
  });

  const response = await fetch(url, {
    method: 'GET',
    headers: buildHeaders(effectiveToken),
    signal,
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(`取得食譜步驟失敗: ${errorText || `HTTP ${response.status}`}`);
  }

  const json = (await response.json().catch(() => null)) as
    | ApiResponse<RecipeStep[]>
    | RecipeStep[]
    | null;

  // 兼容包成 { success, data }
  if (json && !Array.isArray(json) && 'data' in json) {
    if (json.data) return json.data;
    if (json.message) throw new Error(json.message);
  }

  // 兼容直接回傳陣列
  if (Array.isArray(json)) {
    return json as RecipeStep[];
  }

  throw new Error('食譜步驟 API 回傳格式異常');
}

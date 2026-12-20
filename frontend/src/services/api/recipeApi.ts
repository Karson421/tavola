/**
 * Recipe API 服务
 * 负责与后端 Recipe API 的通信
 */

import { buildApiUrl, buildApiUrlWithQuery, API_CONFIG } from '../../config/api';
import { getAuthToken, getAuthTokenAsync } from '../session';
import { getApiLocale } from '../../i18n';
import type { Recipe } from '../../types';

/**
 * 后端 API 响应格式
 */
interface ApiResponse<T> {
  success: boolean;
  message?: string;
  data?: T;
  errors?: string[];
  timestamp?: string;
  statusCode?: number;
}

/**
 * 后端 Recipe 响应 DTO
 */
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

const clampDifficulty = (value?: number): Recipe['difficulty'] =>
  Math.min(Math.max(value ?? 3, 1), 5) as Recipe['difficulty'];

/**
 * 根据ID获取Recipe（支持 locale 翻译）
 * @param id Recipe ID
 * @returns Recipe详情
 */
export const getRecipeById = async (id: string): Promise<Recipe> => {
  try {
    const endpoint = API_CONFIG.ENDPOINTS.RECIPES.GET_BY_ID(id);
    const url = buildApiUrlWithQuery(endpoint, {
      locale: getApiLocale(),
    });

    const token = getAuthToken();

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const errorMessage =
        (errorData as ApiResponse<unknown>)?.message ||
        `HTTP ${response.status}: ${response.statusText}`;
      const errors = (errorData as ApiResponse<unknown>)?.errors || [];
      throw new Error(errors.length > 0 ? errors.join(', ') : errorMessage);
    }

    const apiResponse = (await response.json()) as ApiResponse<RecipeResponseDto>;
    const recipeDto = apiResponse?.data ?? (apiResponse as unknown as RecipeResponseDto);

    if (!recipeDto?.id) {
      throw new Error('获取失败：服务器返回的数据格式不正确');
    }

    return {
      id: recipeDto.id,
      title: recipeDto.title,
      image: recipeDto.imageUri || '',
      difficulty: clampDifficulty(recipeDto.difficulty),
      prepTime: 0,
      cookTime: recipeDto.totalTime || 0,
      calories: recipeDto.totalCalories ? Number(recipeDto.totalCalories) : 0,
      servings: recipeDto.servings ?? undefined,
      ingredients: recipeDto.ingredients.map((ing) => ({
        name: ing.name,
        quantity: ing.quantity,
        unit: ing.unit,
      })),
      steps: recipeDto.steps
        .sort((a, b) => a.stepNumber - b.stepNumber)
        .map((step) => step.description),
    };
  } catch (error) {
    console.error('❌ 获取Recipe详情失败:', error);
    if (error instanceof TypeError && error.message.includes('fetch')) {
      throw new Error('无法连接到服务器，请检查网络连接');
    }
    if (error instanceof Error) {
      throw error;
    }
    throw new Error('获取失败：未知错误');
  }
};

/**
 * URL 导入请求
 */
interface ImportRecipeFromUrlRequest {
  sourceUrl: string;
}

/**
 * 从 URL 导入食谱
 * @param sourceUrl 食谱来源 URL
 * @returns 导入的食谱数据
 */
export const importRecipeFromUrl = async (
  sourceUrl: string
): Promise<Recipe> => {
  try {
    const url = buildApiUrl(API_CONFIG.ENDPOINTS.RECIPES.IMPORT_URL);
    const token = await getAuthTokenAsync();

    const requestBody: ImportRecipeFromUrlRequest = {
      sourceUrl,
    };

    console.log('📤 发送 URL 导入请求:', url, requestBody);

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(requestBody),
    });

    console.log('📥 收到响应:', response.status, response.statusText);

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const errorMessage =
        (errorData as ApiResponse<unknown>)?.message ||
        `HTTP ${response.status}: ${response.statusText}`;
      const errors = (errorData as ApiResponse<unknown>)?.errors || [];

      throw new Error(errors.length > 0 ? errors.join(', ') : errorMessage);
    }

    const apiResponse =
      (await response.json()) as ApiResponse<RecipeResponseDto>;

    if (!apiResponse.success || !apiResponse.data) {
      throw new Error(
        apiResponse.message || '导入失败：服务器返回的数据格式不正确'
      );
    }

    // 转换后端 DTO 为前端 Recipe 类型
    const recipeDto = apiResponse.data;
    const recipe: Recipe = {
      id: recipeDto.id,
      title: recipeDto.title,
      image: recipeDto.imageUri || '',
      difficulty: clampDifficulty(recipeDto.difficulty),
      prepTime: 0, // 后端只有 totalTime，需要拆分
      cookTime: recipeDto.totalTime || 0,
      calories: recipeDto.totalCalories ? Number(recipeDto.totalCalories) : 0,
      ingredients: recipeDto.ingredients.map((ing) => ({
        name: ing.name,
        quantity: ing.quantity,
        unit: ing.unit,
      })),
      steps: recipeDto.steps
        .sort((a, b) => a.stepNumber - b.stepNumber)
        .map((step) => step.description),
    };

    console.log('✅ 食谱导入成功:', recipe.id);
    return recipe;
  } catch (error) {
    console.error('❌ 导入食谱失败:', error);

    // 处理网络错误
    if (error instanceof TypeError && error.message.includes('fetch')) {
      throw new Error(
        '无法连接到服务器，请检查网络连接'
      );
    }

    // 处理其他错误
    if (error instanceof Error) {
      throw error;
    }

    throw new Error('导入失败：未知错误');
  }
};

/**
 * 创建食谱请求
 */
interface CreateRecipeRequest {
  title: string;
  description?: string;
  servings?: number;
  totalTime?: number;
  difficulty?: number;
  totalCalories?: number;
  imageUri?: string;
  ingredients: Array<{
    name: string;
    quantity: number;
    unit?: string;
  }>;
  steps: Array<{
    stepNumber: number;
    description?: string;
    stepMinutes?: number;
  }>;
}

/**
 * 创建食谱
 * @param recipe 食谱数据
 * @returns 创建的食谱数据
 */
export const createRecipe = async (
  recipe: CreateRecipeRequest
): Promise<Recipe> => {
  try {
    const url = buildApiUrl(API_CONFIG.ENDPOINTS.RECIPES.CREATE);

    console.log('📤 发送创建食谱请求:', url, recipe);

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(recipe),
    });

    console.log('📥 收到响应:', response.status, response.statusText);

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const errorMessage =
        (errorData as ApiResponse<unknown>)?.message ||
        `HTTP ${response.status}: ${response.statusText}`;
      const errors = (errorData as ApiResponse<unknown>)?.errors || [];

      throw new Error(errors.length > 0 ? errors.join(', ') : errorMessage);
    }

    const apiResponse =
      (await response.json()) as ApiResponse<RecipeResponseDto>;

    if (!apiResponse.success || !apiResponse.data) {
      throw new Error(
        apiResponse.message || '创建失败：服务器返回的数据格式不正确'
      );
    }

    // 转换后端 DTO 为前端 Recipe 类型
    const recipeDto = apiResponse.data;
    const createdRecipe: Recipe = {
      id: recipeDto.id,
      title: recipeDto.title,
      image: recipeDto.imageUri || '',
      difficulty: clampDifficulty(recipeDto.difficulty),
      prepTime: 0,
      cookTime: recipeDto.totalTime || 0,
      calories: recipeDto.totalCalories ? Number(recipeDto.totalCalories) : 0,
      ingredients: recipeDto.ingredients.map((ing) => ({
        name: ing.name,
        quantity: ing.quantity,
        unit: ing.unit,
      })),
      steps: recipeDto.steps
        .sort((a, b) => a.stepNumber - b.stepNumber)
        .map((step) => step.description),
    };

    console.log('✅ 食谱创建成功:', createdRecipe.id);
    return createdRecipe;
  } catch (error) {
    console.error('❌ 创建食谱失败:', error);

    if (error instanceof TypeError && error.message.includes('fetch')) {
      throw new Error(
        '无法连接到服务器，请检查网络连接'
      );
    }

    if (error instanceof Error) {
      throw error;
    }

    throw new Error('创建失败：未知错误');
  }
};

/**
 * 导入食谱响应DTO（用于列表）
 */
interface ImportedRecipeResponseDto {
  id: string;
  userId: string;
  sourceUrl: string;
  title: string;
  description?: string;
  servings: number;
  totalTime?: number;
  totalCalories?: number;
  imageUri?: string;
  difficulty: number;
  rating: number;
  isFavorite: boolean;
  isVerified: boolean;
  isPromoted: boolean;
  qualityScore: number;
  importStatus: string;
  importError?: string;
  createdAt: string;
  updatedAt: string;
  ingredients: Array<{
    id: string;
    ingredientId?: string;
    originalText: string;
    parsedName?: string;
    quantity?: number;
    unit?: string;
    ingredientName?: string;
  }>;
  steps: Array<{
    stepNumber: number;
    description?: string;
    stepMinutes?: number;
  }>;
}

/**
 * 获取当前用户的导入食谱列表
 * @returns 导入食谱列表
 */
export const getImportedRecipes = async (): Promise<
  ImportedRecipeResponseDto[]
> => {
  try {
    const url = buildApiUrl(API_CONFIG.ENDPOINTS.RECIPES.BASE + '/imported');
    const token = await getAuthTokenAsync();

    console.log('📤 获取导入食谱列表:', url);
    console.log('🔑 Token 状态:', token ? '已提供' : '未提供');

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });

    console.log('📥 收到响应:', response.status, response.statusText);

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const errorMessage =
        (errorData as ApiResponse<unknown>)?.message ||
        `HTTP ${response.status}: ${response.statusText}`;
      const errors = (errorData as ApiResponse<unknown>)?.errors || [];

      throw new Error(errors.length > 0 ? errors.join(', ') : errorMessage);
    }

    const apiResponse = (await response.json()) as ApiResponse<
      ImportedRecipeResponseDto[]
    >;

    if (!apiResponse.success || !apiResponse.data) {
      throw new Error(
        apiResponse.message || '获取失败：服务器返回的数据格式不正确'
      );
    }

    console.log('✅ 获取导入食谱列表成功:', apiResponse.data.length, '条');
    return apiResponse.data;
  } catch (error) {
    console.error('❌ 获取导入食谱列表失败:', error);

    if (error instanceof TypeError && error.message.includes('fetch')) {
      throw new Error(
        '无法连接到服务器，请检查网络连接'
      );
    }

    if (error instanceof Error) {
      throw error;
    }

    throw new Error('获取失败：未知错误');
  }
};

/**
 * 根据ID获取导入食谱详情
 * @param id 导入食谱ID
 * @returns 导入食谱详情
 */
export const getImportedRecipeById = async (
  id: string
): Promise<ImportedRecipeResponseDto> => {
  try {
    const url = buildApiUrl(
      API_CONFIG.ENDPOINTS.RECIPES.BASE + `/imported/${id}`
    );
    const token = await getAuthTokenAsync();

    console.log('📤 获取导入食谱详情:', url);

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });

    console.log('📥 收到响应:', response.status, response.statusText);

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const errorMessage =
        (errorData as ApiResponse<unknown>)?.message ||
        `HTTP ${response.status}: ${response.statusText}`;
      const errors = (errorData as ApiResponse<unknown>)?.errors || [];

      throw new Error(errors.length > 0 ? errors.join(', ') : errorMessage);
    }

    const apiResponse =
      (await response.json()) as ApiResponse<ImportedRecipeResponseDto>;

    if (!apiResponse.success || !apiResponse.data) {
      throw new Error(
        apiResponse.message || '获取失败：服务器返回的数据格式不正确'
      );
    }

    console.log('✅ 获取导入食谱详情成功:', apiResponse.data.id);
    return apiResponse.data;
  } catch (error) {
    console.error('❌ 获取导入食谱详情失败:', error);

    if (error instanceof TypeError && error.message.includes('fetch')) {
      throw new Error(
        '无法连接到服务器，请检查网络连接'
      );
    }

    if (error instanceof Error) {
      throw error;
    }

    throw new Error('获取失败：未知错误');
  }
};

/**
 * 将导入食谱DTO转换为前端Recipe类型
 * @param importedRecipe 导入食谱DTO
 * @returns 前端Recipe对象
 */
export const convertImportedRecipeToRecipe = (
  importedRecipe: ImportedRecipeResponseDto
): Recipe => {
  return {
    id: importedRecipe.id,
    title: importedRecipe.title,
    image: importedRecipe.imageUri || '',
    difficulty: Math.min(Math.max(importedRecipe.difficulty, 1), 5) as
      | 1
      | 2
      | 3
      | 4
      | 5,
    prepTime: 0, // 导入食谱通常没有单独的prepTime
    cookTime: importedRecipe.totalTime || 0,
    calories: importedRecipe.totalCalories
      ? Number(importedRecipe.totalCalories)
      : 0,
    rating: importedRecipe.rating > 0 ? importedRecipe.rating : undefined,
    ingredients: importedRecipe.ingredients.map((ing) => ({
      name: ing.ingredientName || ing.parsedName || ing.originalText,
      quantity: ing.quantity || 0,
      unit: ing.unit || '',
    })),
    steps: importedRecipe.steps
      .sort((a, b) => a.stepNumber - b.stepNumber)
      .map((step) => step.description || ''),
  };
};

/**
 * 根据ID获取导入食谱并转换为Recipe格式
 * @param id 导入食谱ID
 * @returns 前端Recipe对象
 */
export const getImportedRecipeAsRecipe = async (
  id: string
): Promise<Recipe> => {
  const importedRecipe = await getImportedRecipeById(id);
  return convertImportedRecipeToRecipe(importedRecipe);
};

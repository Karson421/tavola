import { buildApiUrlWithQuery } from '../../config/api';
import { getAuthTokenAsync } from '../session';

export const RECIPES_DATA_VERSION_ENDPOINT = '/api/recipes/data-version';

type ApiResponse<T> = {
  success: boolean;
  data?: T;
  message?: string;
  errors?: string[];
};

type DataVersionPayload = {
  dataVersion: string;
};

export type GetRecipesDataVersionParams = {
  token?: string;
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

export async function getRecipesDataVersion(
  params: GetRecipesDataVersionParams = {}
): Promise<string> {
  const { token, signal } = params;
  const effectiveToken = token || await getAuthTokenAsync();
  const url = buildApiUrlWithQuery(RECIPES_DATA_VERSION_ENDPOINT);

  const response = await fetch(url, {
    method: 'GET',
    headers: buildHeaders(effectiveToken),
    signal,
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => '');
    throw new Error(`Failed to fetch data version: ${errorText || `HTTP ${response.status}`}`);
  }

  const json = (await response.json().catch(() => null)) as
    | ApiResponse<DataVersionPayload>
    | DataVersionPayload
    | null;

  if (json && !('data' in json) && 'dataVersion' in json) {
    return json.dataVersion;
  }

  if (json && 'data' in json) {
    if (json.data?.dataVersion) return json.data.dataVersion;
    if (json.message) throw new Error(json.message);
  }

  throw new Error('Data version response format is invalid');
}

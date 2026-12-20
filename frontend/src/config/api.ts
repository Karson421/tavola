/**
 * API 配置
 * 定义后端 API 的基础 URL 和端点
 *
 * 重要提示：
 * 1. 开发环境配置：
 *    - Android 虚拟机：使用 'http://10.0.2.2:5050'（10.0.2.2 是虚拟机访问宿主机的特殊 IP）
 *    - iOS 模拟器：使用 'http://localhost:5050'
 *    - 实机（Android/iOS）：优先从 Expo dev host 自动获取电脑 IP；
 *      若获取失败，设置 EXPO_PUBLIC_DEV_API_HOST / EXPO_PUBLIC_DEV_API_PORT
 *
 * 2. HTTPS 证书问题：
 *    - 开发环境建议使用 HTTP 避免自签名证书问题
 *    - 生产环境必须使用 HTTPS
 *
 * 3. 网络连接：
 *    - 确保后端服务正在运行
 *    - 确保设备和电脑在同一网络（如果使用 IP 地址）
 */

// 检测运行平台
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';

const DEV_API_HOST = process.env.EXPO_PUBLIC_DEV_API_HOST;
const DEV_API_PORT = process.env.EXPO_PUBLIC_DEV_API_PORT ?? '5050';

const getHostFromExpo = (): string | null => {
  const expoConfig = Constants.expoConfig as { hostUri?: string } | null;
  // 尝试从 Expo 提供的信息中提取主机IP
  const hostUri =
    expoConfig?.hostUri ??
    (Constants as any).manifest?.debuggerHost ??
    (Constants as any).manifest2?.extra?.expoGo?.debuggerHost ??
    (Constants as any).debuggerHost;

  if (!hostUri || typeof hostUri !== 'string') {
    return null;
  }

  const host = hostUri.split(':')[0];
  if (host.includes('.exp.direct') || host.includes('.expo.dev')) {
    return null;
  }

  return host;
};

// 根据平台选择合适的基础 URL
const getDevBaseUrl = () => {
  if (Platform.OS === 'web') return `http://${DEV_API_HOST || 'localhost'}:${DEV_API_PORT}`;
  if (Platform.OS === 'android') {
    // Android 虚拟机使用 10.0.2.2 访问宿主机
    // 如果是物理设备，可以改为电脑的 IP 地址
    if (!Device.isDevice) {
      return `http://10.0.2.2:${DEV_API_PORT}`; // Android 虚拟机
    }
  } else {
    // iOS 实机需要使用电脑 IP；模拟器可以使用 localhost
    if (!Device.isDevice) {
      return `http://localhost:${DEV_API_PORT}`; // iOS 模拟器
    }
  }

  const host = DEV_API_HOST || getHostFromExpo();
  if (host) {
    return `http://${host}:${DEV_API_PORT}`;// 实机使用电脑 IP
  }

  console.warn(
    '未找到可用的开发 API 地址，请设置 EXPO_PUBLIC_DEV_API_HOST。'
  );
  return `http://localhost:${DEV_API_PORT}`;
};

// Sample recipes change the catalogue, never the network destination.
// Web deployments use a same-origin proxy. Devices can override the Expo host.
const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, '') ??
  (__DEV__ ? getDevBaseUrl() : Platform.OS === 'web' ? '' : 'http://localhost:5050');

export const API_CONFIG = {
  BASE_URL: API_BASE_URL,
  ENDPOINTS: {
    RECIPES: {
      BASE: '/api/recipes',
      IMPORT_URL: '/api/recipes/import-url',
      GET_ALL: '/api/recipes',
      GET_BY_ID: (id: string) => `/api/recipes/${id}`,
      CREATE: '/api/recipes',
      UPDATE: (id: string) => `/api/recipes/${id}`,
      DELETE: (id: string) => `/api/recipes/${id}`,
    },
  },
} as const;

/**
 * 构建完整的 API URL
 */
export const buildApiUrl = (endpoint: string): string => {
  // 如果 endpoint 已经是完整 URL，直接返回
  if (endpoint.startsWith('http://') || endpoint.startsWith('https://')) {
    return endpoint;
  }
  // 移除开头的斜杠（如果有）
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint.slice(1) : endpoint;
  return `${API_BASE_URL}/${cleanEndpoint}`;
};

/**
 * 构建带查询参数的 API URL
 * 不使用 `new URL(relative)`，因为生产 Web 构建中 API_BASE_URL 可能为空字符串，
 * 相对路径交给 `new URL` 会抛出 TypeError。这里统一用 URLSearchParams 拼接。
 */
export const buildApiUrlWithQuery = (
  endpoint: string,
  params: Record<string, string | number | null | undefined> = {}
): string => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const query = search.toString();
  if (!query) {
    return buildApiUrl(endpoint);
  }
  const base = buildApiUrl(endpoint);
  return `${base}${base.includes('?') ? '&' : '?'}${query}`;
};

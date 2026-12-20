import React, { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { GroceryItem } from '../types';
import {
  getShoppingItems,
  type CreateShoppingItemRequest,
  type UpdateShoppingItemRequest,
  type ShoppingItemResponse,
} from '../services/api/shoppingItemsApi';
import {
  enqueueGroceryOperation,
  enqueueGroceryOperations,
  syncGroceryQueue,
  getPendingGroceryOperations,
  type GrocerySyncQueueItem,
} from '../services/grocerySync';


const STORAGE_KEY = 'grocery.items';

interface GroceryContextType {
  items: GroceryItem[];
  addToGrocery: (name: string, quantity?: number, unit?: string, sourceRecipe?: string) => Promise<void>;
  addMultipleToGrocery: (items: Array<{ name: string; quantity?: number; unit?: string; sourceRecipe?: string }>) => Promise<void>;
  removeFromGrocery: (id: string) => Promise<void>;
  removeMultipleFromGrocery: (ids: string[]) => Promise<void>;
  toggleItem: (id: string) => Promise<void>;
  clearGrocery: () => Promise<void>;
  clearCompleted: () => Promise<void>;
  refreshItems: () => Promise<void>;
  isLoading: boolean;
}

const GroceryContext = createContext<GroceryContextType | undefined>(undefined);

// 将服务器响应转换为本地格式
function serverItemToLocal(item: ShoppingItemResponse, previousItems: GroceryItem[] = []): GroceryItem {
  // 如果 ingredientName 为 null 或 undefined，尝试使用其他信息
  // 或者显示一个默认值，但最好记录警告
  const name = item.ingredientName;
  if (!name && __DEV__) {
    console.warn('[GroceryContext] Server item missing ingredientName:', item);
  }
  const resolvedName = name || `Ingredient ${item.ingredientId || 'Unknown'}`;
  // sourceRecipe is local-only metadata; keep it across server refreshes by matching name.
  const previous = previousItems.find(
    (entry) => entry.id === item.id || entry.name.toLowerCase() === resolvedName.toLowerCase()
  );

  return {
    id: item.id, // 使用服务器ID作为本地ID
    serverId: item.id,
    name: resolvedName,
    quantity: Number(item.quantity),
    unit: item.unit || undefined,
    isCompleted: item.isPurchased,
    sourceRecipe: previous?.sourceRecipe,
  };
}

// 将本地格式转换为服务器请求格式
function localItemToServerRequest(item: GroceryItem) {
  return {
    ingredientName: item.name,
    quantity: item.quantity || 1,
    unit: item.unit || undefined,
    isPurchased: item.isCompleted,
  };
}

/**
 * Overlay operations that are still waiting in the offline sync queue on top
 * of the server snapshot, so a refresh never drops optimistic local changes.
 */
function reconcilePendingOperations(
  serverItems: GroceryItem[],
  pending: GrocerySyncQueueItem[],
  previousItems: GroceryItem[]
): GroceryItem[] {
  if (pending.length === 0) return serverItems;

  const pendingDeleteServerIds = new Set<string>();
  const pendingDeleteLocalIds = new Set<string>();
  for (const op of pending) {
    if (op.operation !== 'delete') continue;
    if (op.serverId) pendingDeleteServerIds.add(op.serverId);
    pendingDeleteLocalIds.add(op.localId);
  }

  let result = serverItems.filter(
    (item) =>
      !(item.serverId && pendingDeleteServerIds.has(item.serverId)) &&
      !pendingDeleteLocalIds.has(item.id)
  );

  for (const op of pending) {
    if (op.operation !== 'update' || !op.serverId) continue;
    const data = op.data as UpdateShoppingItemRequest | undefined;
    if (!data) continue;
    result = result.map((item) =>
      item.serverId === op.serverId || item.id === op.serverId
        ? {
            ...item,
            isCompleted:
              data.isPurchased !== undefined ? data.isPurchased : item.isCompleted,
            quantity: data.quantity !== undefined ? data.quantity : item.quantity,
            unit: data.unit !== undefined ? data.unit : item.unit,
          }
        : item
    );
  }

  for (const op of pending) {
    if (op.operation !== 'create') continue;
    // A pending delete for the same temporary item cancels the create.
    if (pendingDeleteLocalIds.has(op.localId)) continue;
    const alreadyPresent = result.some(
      (item) => item.id === op.localId || (op.serverId && item.serverId === op.serverId)
    );
    if (alreadyPresent) continue;

    const previous = previousItems.find((item) => item.id === op.localId);
    if (previous) {
      result.push(previous);
      continue;
    }
    const data = op.data as CreateShoppingItemRequest | undefined;
    if (!data?.ingredientName) continue;
    result.push({
      id: op.localId,
      name: data.ingredientName,
      quantity: data.quantity,
      unit: data.unit,
      isCompleted: data.isPurchased ?? false,
    });
  }

  return result;
}

export function GroceryProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<GroceryItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isInitialized, setIsInitialized] = useState(false);
  const itemsRef = useRef<GroceryItem[]>([]);
  itemsRef.current = items;

  // 初始化：从数据库加载数据
  useEffect(() => {
    initializeItems();
  }, []);

  // 保存到本地存储（作为缓存）
  useEffect(() => {
    if (isInitialized) {
      saveItemsToLocal();
    }
  }, [items, isInitialized]);

  const initializeItems = useCallback(async () => {
    try {
      setIsLoading(true);

      // 1. 先尝试从数据库加载（服务器是数据源）
      try {
        const serverItems = await getShoppingItems();
        if (__DEV__) {
          console.log('[GroceryContext] Loaded from server:', serverItems.length, 'items');
          console.log('[GroceryContext] Server items data:', JSON.stringify(serverItems, null, 2));
        }
        const localItems = serverItems.map((item) => serverItemToLocal(item, itemsRef.current));
        // Keep optimistic items that are still waiting in the offline sync
        // queue (e.g. an item added while a previous sync was in flight).
        const pendingOps = await getPendingGroceryOperations();
        const mergedItems = reconcilePendingOperations(
          localItems,
          pendingOps,
          itemsRef.current
        );
        if (__DEV__) {
          console.log('[GroceryContext] Converted to local items:', mergedItems.length);
          console.log('[GroceryContext] Local items:', JSON.stringify(mergedItems, null, 2));
        }

        // A successful response also covers cookie-authenticated guests.
        itemsRef.current = mergedItems;
        setItems(mergedItems);
        await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(mergedItems));
      } catch (error) {
        console.error('[GroceryContext] Failed to load from server:', error);
        // 2. 如果数据库加载失败（离线或网络错误），从本地存储加载
        const stored = await AsyncStorage.getItem(STORAGE_KEY);
        if (stored) {
          const localItems = JSON.parse(stored) as GroceryItem[];
          const pendingOps = await getPendingGroceryOperations();
          const mergedItems = reconcilePendingOperations(
            localItems,
            pendingOps,
            itemsRef.current
          );
          if (__DEV__) {
            console.log('[GroceryContext] Loaded from local storage (offline mode):', mergedItems.length, 'items');
          }
          itemsRef.current = mergedItems;
          setItems(mergedItems);
        } else {
          if (__DEV__) {
            console.log('[GroceryContext] No local storage data found, showing empty list');
          }
          setItems([]);
        }
      }
    } catch (error) {
      console.error('[GroceryContext] Failed to initialize grocery items:', error);
      // 如果所有都失败，尝试从本地存储加载作为最后的后备
      try {
        const stored = await AsyncStorage.getItem(STORAGE_KEY);
        if (stored) {
          const localItems = JSON.parse(stored) as GroceryItem[];
          setItems(localItems);
          if (__DEV__) {
            console.log('[GroceryContext] Fallback to local storage:', localItems.length, 'items');
          }
        } else {
          setItems([]);
        }
      } catch (fallbackError) {
        console.error('[GroceryContext] Fallback to local storage also failed:', fallbackError);
        setItems([]);
      }
    } finally {
      setIsLoading(false);
      setIsInitialized(true);
    }
  }, []);

  const saveItemsToLocal = async () => {
    try {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(itemsRef.current));
    } catch (error) {
      console.error('Failed to save grocery items to local storage:', error);
    }
  };

  const refreshItems = useCallback(async () => {
    await initializeItems();
  }, [initializeItems]);

  const addToGrocery = useCallback(async (name: string, quantity?: number, unit?: string, sourceRecipe?: string) => {
    const tempId = `temp-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const newItem: GroceryItem = {
      id: tempId,
      name,
      quantity,
      unit,
      isCompleted: false,
      sourceRecipe,
    };

    // 乐观更新：先添加到本地
    itemsRef.current = [...itemsRef.current, newItem];
    setItems(itemsRef.current);

    // 将操作加入同步队列
    await enqueueGroceryOperation(
      'create',
      tempId,
      undefined,
      localItemToServerRequest(newItem)
    );

    // 尝试立即同步
    try {
      await syncGroceryQueue();
      // 同步成功后，从服务器重新加载以获取正确的 serverId
      await refreshItems();
    } catch (error) {
      // 同步失败时，操作已保存在队列中，稍后会自动重试
      if (__DEV__) {
        console.log('[GroceryContext] Sync failed, queued for retry:', error);
      }
    }
  }, [refreshItems]);

  const addMultipleToGrocery = useCallback(async (itemsToAdd: Array<{ name: string; quantity?: number; unit?: string; sourceRecipe?: string }>) => {
    if (itemsToAdd.length === 0) return;

    if (__DEV__) {
      console.log('[GroceryContext] Batch adding items:', itemsToAdd.length);
    }

    const baseTime = Date.now();
    // 为每个食材生成唯一的临时ID和本地项
    const newItems: GroceryItem[] = itemsToAdd.map((item, index) => {
      // 使用 baseTime + index 确保每个ID都是唯一的
      const tempId = `temp-${baseTime + index}-${Math.random().toString(36).substr(2, 9)}`;
      return {
        id: tempId,
        name: item.name,
        quantity: item.quantity,
        unit: item.unit,
        isCompleted: false,
        sourceRecipe: item.sourceRecipe,
      };
    });

    // 乐观更新：一次性添加所有项到本地状态
    itemsRef.current = [...itemsRef.current, ...newItems];
    setItems(itemsRef.current);

    if (__DEV__) {
      console.log('[GroceryContext] Added to local state:', newItems.length, 'items');
    }

    // 批量将所有操作加入同步队列（避免竞态条件）
    await enqueueGroceryOperations(
      newItems.map((item, index) => ({
        operation: 'create' as const,
        localId: item.id,
        serverId: undefined,
        data: localItemToServerRequest(item),
        timestamp: baseTime + index, // 确保时间戳唯一且有序
      }))
    );

    if (__DEV__) {
      console.log('[GroceryContext] Enqueued operations:', newItems.length);
    }

    // 统一同步一次
    try {
      await syncGroceryQueue();
      if (__DEV__) {
        console.log('[GroceryContext] Batch sync completed');
      }
      // 同步完成后刷新，获取服务器返回的正确ID
      await refreshItems();
    } catch (error) {
      // 同步失败时，操作已保存在队列中，稍后会自动重试
      if (__DEV__) {
        console.log('[GroceryContext] Batch sync failed, queued for retry:', error);
      }
    }
  }, [refreshItems]);

  const removeFromGrocery = useCallback(async (id: string) => {
    const item = itemsRef.current.find((i) => i.id === id);
    if (!item) return;
    const itemServerId = item.serverId;

    // 乐观更新：从本地状态中删除
    itemsRef.current = itemsRef.current.filter((entry) => entry.id !== id);
    setItems(itemsRef.current);

    // 将操作加入同步队列
    // 未同步的临时项会以 localId 入队，同步时与待创建操作互相抵消。
    await enqueueGroceryOperation('delete', id, itemServerId);

    // 尝试立即同步
    try {
      await syncGroceryQueue();
    } catch (error) {
      // 同步失败时，操作已保存在队列中，稍后会自动重试
      if (__DEV__) {
        console.log('[GroceryContext] Delete sync failed, queued for retry:', error);
      }
    }
  }, []);

  // 批量删除多个购物车项
  const removeMultipleFromGrocery = useCallback(async (ids: string[]) => {
    if (ids.length === 0) return;

    const idsToRemove = new Set(ids);
    const deleteOperations: Array<{ localId: string; serverId?: string }> = [];

    for (const item of itemsRef.current) {
      if (idsToRemove.has(item.id)) {
        deleteOperations.push({
          localId: item.id,
          serverId: item.serverId,
        });
      }
    }
    if (deleteOperations.length === 0) return;

    // 从本地状态中批量删除
    itemsRef.current = itemsRef.current.filter((item) => !idsToRemove.has(item.id));
    setItems(itemsRef.current);

    if (__DEV__) {
      console.log('[GroceryContext] Batch removing:', deleteOperations.length, 'items');
    }

    // 批量加入同步队列
    const baseTime = Date.now();
    await enqueueGroceryOperations(
      deleteOperations.map((op, index) => ({
        operation: 'delete' as const,
        localId: op.localId,
        serverId: op.serverId,
        timestamp: baseTime + index,
      }))
    );

    if (__DEV__) {
      console.log('[GroceryContext] Enqueued delete operations:', deleteOperations.length);
      console.log('[GroceryContext] Batch delete operations will be synced when GroceryScreen is focused');
    }

    // 注意：这里不立即同步，因为 Context 中无法访问 Clerk 的 getToken
    // 删除操作已加入队列，会在以下时机同步到数据库：
    // 1. 用户返回购物车页面时（GroceryScreen 的 useFocusEffect 会同步队列）
    // 2. 其他触发同步的操作（如添加/删除其他项）
    // 3. 应用重新连接到网络时

    // 尝试立即同步（可能会因为缺少 token 而失败，但会保留在队列中）
    try {
      await syncGroceryQueue();
      if (__DEV__) {
        console.log('[GroceryContext] Batch delete sync attempted (may be queued if no token)');
      }
    } catch (error) {
      // 同步失败时，操作已保存在队列中，稍后会自动重试
      if (__DEV__) {
        console.log('[GroceryContext] Batch delete sync failed, queued for retry:', error);
      }
    }
  }, []);

  const toggleItem = useCallback(async (id: string) => {
    // A React state updater may run after the network operation is scheduled.
    const current = itemsRef.current.find(item=>item.id===id);
    if (!current) return;
    const finalUpdatedItem = {...current,isCompleted:!current.isCompleted};
    const itemServerId=current.serverId;
    itemsRef.current=itemsRef.current.map(item=>item.id===id?finalUpdatedItem:item);
    setItems(itemsRef.current);
    if (itemServerId) {
      // 已同步到服务器：加入更新队列
      await enqueueGroceryOperation(
        'update',
        id,
        itemServerId,
        {
          isPurchased: finalUpdatedItem.isCompleted,
          quantity: finalUpdatedItem.quantity,
          unit: finalUpdatedItem.unit,
        }
      );
    } else {
      // 未同步：加入创建队列
      await enqueueGroceryOperation(
        'create',
        id,
        undefined,
        localItemToServerRequest(finalUpdatedItem)
      );
    }

    // 尝试立即同步
    try {
      await syncGroceryQueue();
      // 同步成功后，从服务器重新加载以获取正确的 serverId（如果是创建操作）
      if (!itemServerId) {
        await refreshItems();
      }
    } catch (error) {
      // 同步失败时，操作已保存在队列中，稍后会自动重试
      if (__DEV__) {
        console.log('[GroceryContext] Toggle sync failed, queued for retry:', error);
      }
    }
  }, [refreshItems]);

  const clearGrocery = useCallback(async () => {
    const itemsToClear = itemsRef.current;

    // 乐观更新：先清空本地
    itemsRef.current = [];
    setItems([]);
    // 同时清空本地存储，确保离线时的一致性
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify([]));

    // 将所有删除操作加入同步队列（未同步的临时项会取消其待创建操作）
    for (const item of itemsToClear) {
      await enqueueGroceryOperation('delete', item.id, item.serverId);
    }

    // 尝试立即同步
    try {
      await syncGroceryQueue();
    } catch (error) {
      // 同步失败时，操作已保存在队列中，稍后会自动重试
      // 注意：即使同步失败，本地状态和本地存储已经清空，这是正确的离线行为
      if (__DEV__) {
        console.log('[GroceryContext] Clear sync failed, queued for retry:', error);
      }
    }
  }, [items]);

  const clearCompleted = useCallback(async () => {
    const currentItems = itemsRef.current;
    const completedItems = currentItems.filter((item) => item.isCompleted);
    const remainingItems = currentItems.filter((item) => !item.isCompleted);

    // 乐观更新：先更新本地
    itemsRef.current = remainingItems;
    setItems(remainingItems);

    // 将所有删除操作加入同步队列（未同步的临时项会取消其待创建操作）
    for (const item of completedItems) {
      await enqueueGroceryOperation('delete', item.id, item.serverId);
    }

    // 尝试立即同步
    try {
      await syncGroceryQueue();
    } catch (error) {
      // 同步失败时，操作已保存在队列中，稍后会自动重试
      if (__DEV__) {
        console.log('[GroceryContext] Clear completed sync failed, queued for retry:', error);
      }
    }
  }, [items]);

  return (
    <GroceryContext.Provider
      value={{
        items,
        addToGrocery,
        addMultipleToGrocery,
        removeFromGrocery,
        removeMultipleFromGrocery,
        toggleItem,
        clearGrocery,
        clearCompleted,
        refreshItems,
        isLoading,
      }}
    >
      {children}
    </GroceryContext.Provider>
  );
}

export function useGrocery() {
  const context = useContext(GroceryContext);
  if (!context) {
    throw new Error('useGrocery must be used within a GroceryProvider');
  }
  return context;
}

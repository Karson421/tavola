import { DEV_MODE } from '../config/devMode';
import { devModeSections, featuredRecipe } from '../data/homePageData';

const previewPrefix = '00000000-0000-4000-8000-';
function serverRecipeId(id:string) {
  return DEV_MODE && /^\d{1,12}$/.test(id) ? previewPrefix + id.padStart(12,'0') : id;
}
import React, { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Recipe } from '../types';
import {
  createScheduledRecipe,
  deleteScheduledRecipe,
  getScheduledRecipes,
  updateScheduledRecipe,
  type ScheduledRecipeResponse,
} from '../services/api/scheduledRecipesApi';
import { getUserId } from '../services/session';

const STORAGE_KEY = 'mealPlan.queue';
const PENDING_DELETES_KEY = 'mealPlan.scheduledDeletes';

export interface QueueItem {
  recipe: Recipe;
  addedAt: number;
  scheduledFor?: number; // timestamp for scheduled cooking time
  scheduledId?: string;
  ownerUserId?: string;
  serverUpdatedAt?: string;
  clientUpdatedAt?: number;
  syncStatus?: 'pending' | 'synced' | 'error';
}

interface QueueContextType {
  queue: QueueItem[];
  addToQueue: (recipe: Recipe, scheduledFor?: Date) => number;
  rescheduleQueueItem: (recipeId: string, addedAt: number, scheduledFor?: number) => void;
  restoreQueueItem: (item: QueueItem) => void;
  removeFromQueue: (index: number) => void;
  removeFromQueueById: (recipeId: string, addedAt: number) => void;
  clearQueue: () => void;
}

function sortQueue(items: QueueItem[]): QueueItem[] {
  return [...items].sort((a, b) => {
    if (!a.scheduledFor && !b.scheduledFor) return 0;
    if (!a.scheduledFor) return 1;
    if (!b.scheduledFor) return -1;
    return a.scheduledFor - b.scheduledFor;
  });
}

function parseServerTime(value?: string): number | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

function buildRecipeFromSummary(
  summary: NonNullable<ScheduledRecipeResponse['recipe']>,
  fallback?: Recipe
): Recipe {
  return {
    id: summary.id,
    title: summary.title,
    image: summary.imageUri ?? fallback?.image ?? '',
    localImage: fallback?.localImage,
    difficulty: fallback?.difficulty ?? 3,
    prepTime: fallback?.prepTime ?? 0,
    cookTime: summary.totalTime ?? fallback?.cookTime ?? 0,
    calories: summary.totalCalories != null ? Number(summary.totalCalories) : (fallback?.calories ?? 0),
    ingredients: fallback?.ingredients ?? [],
    steps: fallback?.steps ?? [],
    rating: fallback?.rating,
  };
}

function buildQueueFromServer(
  queue: QueueItem[],
  serverItems: ScheduledRecipeResponse[]
): QueueItem[] {
  const localOnly = queue.filter(item=>!item.scheduledId);

  const recipeById = new Map(queue.map((item) => [item.recipe.id, item.recipe]));
  const next: QueueItem[] = [...localOnly];

  for (const item of serverItems) {
    if (!item.recipe) continue;
    const localId = item.recipeId.startsWith(previewPrefix)
      ? String(Number(item.recipeId.slice(previewPrefix.length))) : item.recipeId;
    const local = localId !== item.recipeId
      ? [featuredRecipe,...devModeSections.flatMap(section=>section.data)].find(r=>r.id===localId)
      : undefined;
    const recipe = local || buildRecipeFromSummary(item.recipe, recipeById.get(localId));
    const scheduledAt = parseServerTime(item.scheduledAt);
    if (scheduledAt === null) continue;
    const createdAt = parseServerTime(item.createdAt) ?? scheduledAt;
    const existingLocal = queue.find((entry) => entry.scheduledId === item.id);
    // A reschedule that has not reached the server yet must survive a
    // server refresh: keep the local optimistic value until it syncs.
    const hasPendingLocalEdit =
      existingLocal?.syncStatus === 'pending' &&
      existingLocal.scheduledFor !== undefined;
    next.push({
      recipe: {...recipe, id: DEV_MODE ? recipe.id : item.recipeId},
      addedAt: existingLocal?.addedAt ?? createdAt,
      scheduledFor: hasPendingLocalEdit ? existingLocal.scheduledFor : scheduledAt,
      scheduledId: item.id,
      ownerUserId: item.userId,
      serverUpdatedAt: hasPendingLocalEdit ? existingLocal.serverUpdatedAt : item.updatedAt,
      clientUpdatedAt: hasPendingLocalEdit
        ? existingLocal.clientUpdatedAt
        : createdAt,
      syncStatus: hasPendingLocalEdit ? 'pending' : ('synced' as const),
    });
  }

  next.sort((a, b) => {
    if (!a.scheduledFor && !b.scheduledFor) return 0;
    if (!a.scheduledFor) return 1;
    if (!b.scheduledFor) return -1;
    return a.scheduledFor - b.scheduledFor;
  });

  return next;
}

const QueueContext = createContext<QueueContextType | undefined>(undefined);

export function QueueProvider({ children }: { children: ReactNode }) {
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [queueLoaded, setQueueLoaded] = useState(false);
  const [pendingDeletesLoaded, setPendingDeletesLoaded] = useState(false);
  const pendingDeletesRef = useRef<{ id: string; clientUpdatedAt: number }[]>([]);
  const pendingCreateDeletesRef = useRef(new Set<string>());
  const syncInFlightRef = useRef(false);
  const syncRequestedRef = useRef(false);
  const createInFlightRef = useRef(new Set<string>());
  const updateInFlightRef = useRef(new Set<string>());
  const refreshInFlightRef = useRef(false);
  const queueRef = useRef<QueueItem[]>([]);
  queueRef.current = queue;

  useEffect(() => {
    void loadQueue();
    void loadPendingDeletes();
  }, []);

  useEffect(() => {
    if(queueLoaded) saveQueue();
  }, [queue,queueLoaded]);

  const loadQueue = async () => {
    try {
      const stored = await AsyncStorage.getItem(STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        // Migrate old format (Recipe[]) to new format (QueueItem[])
        const migrated: QueueItem[] = parsed.map((item: Recipe | QueueItem) => {
          if ('recipe' in item && 'addedAt' in item) {
            const existing = item as QueueItem;
            const resolvedStatus = existing.syncStatus
              ?? (existing.scheduledId ? 'synced' : existing.scheduledFor ? 'pending' : undefined);
            return {
              ...existing,
              ownerUserId: existing.ownerUserId,
              clientUpdatedAt: existing.clientUpdatedAt ?? existing.addedAt,
              syncStatus: resolvedStatus,
            };
          }
          // Old format: item is a Recipe directly
          return {
            recipe: item as Recipe,
            addedAt: Date.now(),
            clientUpdatedAt: Date.now(),
            ownerUserId: getUserId(),
          };
        });
        // Sort by scheduledFor time
        migrated.sort((a, b) => {
          if (!a.scheduledFor && !b.scheduledFor) return 0;
          if (!a.scheduledFor) return 1;
          if (!b.scheduledFor) return -1;
          return a.scheduledFor - b.scheduledFor;
        });
        setQueue(migrated);
      }
      setQueueLoaded(true);
    } catch (error) {
      console.error('Failed to load queue:', error);
      setQueueLoaded(true);
    }
  };

  const loadPendingDeletes = async () => {
    try {
      const stored = await AsyncStorage.getItem(PENDING_DELETES_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          pendingDeletesRef.current = parsed.filter(
            (item): item is { id: string; clientUpdatedAt: number } =>
              typeof item?.id === 'string' && typeof item?.clientUpdatedAt === 'number'
          );
        }
      }
    } catch (error) {
      console.error('Failed to load pending scheduled deletes:', error);
    } finally {
      setPendingDeletesLoaded(true);
    }
  };

  const saveQueue = async () => {
    try {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(queue));
    } catch (error) {
      console.error('Failed to save queue:', error);
    }
  };

  const removePendingDelete = useCallback(async (scheduledId: string) => {
    const next = pendingDeletesRef.current.filter((item) => item.id !== scheduledId);
    if (next.length === pendingDeletesRef.current.length) return;
    pendingDeletesRef.current = next;
    await AsyncStorage.setItem(PENDING_DELETES_KEY, JSON.stringify(next));
  }, []);

  const refreshScheduledFromServer = useCallback(async () => {
    if (refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    try {
      const serverItems = await getScheduledRecipes();
      // Items with a pending offline delete must not reappear from the server.
      const pendingDeleteIds = new Set(pendingDeletesRef.current.map((entry) => entry.id));
      const visibleServerItems = serverItems.filter((item) => !pendingDeleteIds.has(item.id));
      setQueue((prev) => buildQueueFromServer(prev, visibleServerItems));
    } catch (error) {
      console.warn('Failed to refresh scheduled recipes:', error);
    } finally {
      refreshInFlightRef.current = false;
    }
  }, []);

  const requestScheduledDelete = useCallback(async (scheduledId: string) => {
    const clientUpdatedAt = Date.now();
    try {
      await deleteScheduledRecipe({ id: scheduledId });
      await removePendingDelete(scheduledId);
      await refreshScheduledFromServer();
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status === 404 || status === 403) {
        await removePendingDelete(scheduledId);
        await refreshScheduledFromServer();
        return;
      }

      console.warn('Failed to delete scheduled recipe:', error);
      pendingDeletesRef.current = [
        ...pendingDeletesRef.current,
        { id: scheduledId, clientUpdatedAt },
      ];
      try {
        await AsyncStorage.setItem(
          PENDING_DELETES_KEY,
          JSON.stringify(pendingDeletesRef.current)
        );
      } catch (storageError) {
        console.error('Failed to persist pending deletes:', storageError);
      }
    }
  }, [removePendingDelete, refreshScheduledFromServer]);

  const syncScheduledCreate = useCallback(async (item: QueueItem): Promise<boolean> => {
    if (!item.scheduledFor) return false;
    // Drafts and AI recipes without a database UUID stay on this device.
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(serverRecipeId(item.recipe.id))) return false;
    if (item.scheduledId && item.syncStatus === 'synced') return false;
    const key = `${item.recipe.id}-${item.addedAt}`;
    if (createInFlightRef.current.has(key)) return false;

    createInFlightRef.current.add(key);
    try {
      const scheduledAt = new Date(item.scheduledFor).toISOString();
      const created = await createScheduledRecipe({
        recipeId: serverRecipeId(item.recipe.id),
        scheduledAt,
        clientUpdatedAt: item.clientUpdatedAt
          ? new Date(item.clientUpdatedAt).toISOString()
          : undefined,
      });

      if (pendingCreateDeletesRef.current.has(key)) {
        pendingCreateDeletesRef.current.delete(key);
        void requestScheduledDelete(created.id);
        return true;
      }

      let found = false;
      setQueue((prev) => {
        const next = prev.map((entry) => {
          if (entry.recipe.id !== item.recipe.id || entry.addedAt !== item.addedAt) {
            return entry;
          }
          found = true;
          // If the user rescheduled while the create was in flight, keep the
          // entry pending so the sync loop pushes the newer time right away.
          const changedMidFlight =
            entry.scheduledFor !== item.scheduledFor ||
            (entry.clientUpdatedAt ?? 0) !== (item.clientUpdatedAt ?? 0);
          return {
            ...entry,
            scheduledId: created.id,
            ownerUserId: created.userId,
            serverUpdatedAt: created.updatedAt,
            syncStatus: changedMidFlight ? ('pending' as const) : ('synced' as const),
          };
        });

        if (found) return next;

        const alreadyAdded = prev.some((entry) => entry.scheduledId === created.id);
        if (alreadyAdded) return next;

        return [
          ...next,
          {
            ...item,
            scheduledId: created.id,
            ownerUserId: created.userId,
            serverUpdatedAt: created.updatedAt,
            syncStatus: 'synced' as const,
          },
        ];
      });
      return true;
    } catch (error) {
      console.warn('Failed to sync scheduled recipe:', error);
      return false;
    } finally {
      createInFlightRef.current.delete(key);
    }
  }, [requestScheduledDelete]);

  const syncScheduledUpdate = useCallback(async (item: QueueItem): Promise<boolean> => {
    if (!item.scheduledFor || !item.scheduledId) return false;
    if (item.syncStatus === 'synced') return false;
    const key = `${item.recipe.id}-${item.addedAt}`;
    if (updateInFlightRef.current.has(key)) return false;

    updateInFlightRef.current.add(key);
    const scheduledId = item.scheduledId;
    const clientUpdatedAt = item.clientUpdatedAt ?? Date.now();
    try {
      const updated = await updateScheduledRecipe({
        id: scheduledId,
        scheduledAt: new Date(item.scheduledFor).toISOString(),
        clientUpdatedAt: new Date(clientUpdatedAt).toISOString(),
      });
      setQueue((prev) =>
        prev.map((entry) => {
          if (
            entry.recipe.id !== item.recipe.id ||
            entry.addedAt !== item.addedAt ||
            entry.scheduledId !== scheduledId
          ) {
            return entry;
          }
          // A newer reschedule happened while this request was in flight.
          if ((entry.clientUpdatedAt ?? 0) !== clientUpdatedAt) {
            return entry;
          }
          return {
            ...entry,
            serverUpdatedAt: updated.updatedAt,
            syncStatus: 'synced' as const,
          };
        })
      );
      return true;
    } catch (error) {
      const status = (error as { status?: number }).status;
      console.warn('Failed to update scheduled recipe:', error);
      if (status === 404 || status === 403) {
        // The server entry is gone; recreate it as a pending create.
        setQueue((prev) =>
          prev.map((entry) =>
            entry.recipe.id === item.recipe.id &&
            entry.addedAt === item.addedAt &&
            entry.scheduledId === scheduledId
              ? {
                  ...entry,
                  scheduledId: undefined,
                  serverUpdatedAt: undefined,
                  syncStatus: 'pending' as const,
                }
              : entry
          )
        );
        syncRequestedRef.current = true;
      }
      // Otherwise leave the item pending; the 30s retry loop will try again.
      return false;
    } finally {
      updateInFlightRef.current.delete(key);
    }
  }, []);

  const flushPendingDeletes = useCallback(async () => {
    if (pendingDeletesRef.current.length === 0) return;

    const remaining: { id: string; clientUpdatedAt: number }[] = [];
    for (const item of pendingDeletesRef.current) {
      try {
        await deleteScheduledRecipe({ id: item.id });
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status === 404 || status === 403) {
          continue;
        }
        remaining.push(item);
      }
    }

    if (remaining.length !== pendingDeletesRef.current.length) {
      pendingDeletesRef.current = remaining;
      await AsyncStorage.setItem(PENDING_DELETES_KEY, JSON.stringify(remaining));
    }
  }, []);

  const syncScheduledChanges = useCallback(async () => {
    if (syncInFlightRef.current) {
      // Something changed while a sync pass is running: run another pass
      // once it finishes so pending resolves are not left behind.
      syncRequestedRef.current = true;
      return;
    }
    syncInFlightRef.current = true;
    try {
      do {
        syncRequestedRef.current = false;
        await flushPendingDeletes();
        const snapshot = queueRef.current;
        const pendingCreates = snapshot.filter(
          (item) => item.scheduledFor && !item.scheduledId
        );
        const pendingUpdates = snapshot.filter(
          (item) =>
            item.scheduledFor &&
            !!item.scheduledId &&
            item.syncStatus !== 'synced'
        );
        let createdAny = false;
        for (const item of pendingCreates) {
          const created = await syncScheduledCreate(item);
          if (created) createdAny = true;
        }
        for (const item of pendingUpdates) {
          await syncScheduledUpdate(item);
        }
        if (createdAny) {
          await refreshScheduledFromServer();
        }
      } while (syncRequestedRef.current);
    } finally {
      syncInFlightRef.current = false;
      syncRequestedRef.current = false;
    }
  }, [
    flushPendingDeletes,
    syncScheduledCreate,
    syncScheduledUpdate,
    refreshScheduledFromServer,
  ]);

  useEffect(() => {
    if (!queueLoaded || !pendingDeletesLoaded) return;
    void refreshScheduledFromServer();
  }, [queueLoaded, pendingDeletesLoaded, refreshScheduledFromServer]);

  useEffect(() => {
    if (!queueLoaded || !pendingDeletesLoaded) return;
    void syncScheduledChanges();
  }, [queueLoaded, pendingDeletesLoaded, queue, syncScheduledChanges]);

  useEffect(() => {
    if (!queueLoaded || !pendingDeletesLoaded) return;
    const timer = setInterval(() => {
      void syncScheduledChanges();
    }, 30000);
    return () => clearInterval(timer);
  }, [queueLoaded, pendingDeletesLoaded, syncScheduledChanges]);

  const addToQueue = useCallback((recipe: Recipe, scheduledFor?: Date) => {
    const now = Date.now();
    const newItem: QueueItem = {
      recipe,
      addedAt: now,
      scheduledFor: scheduledFor?.getTime(),
      clientUpdatedAt: now,
      ownerUserId: getUserId(),
      syncStatus: scheduledFor ? ('pending' as const) : undefined,
    };
    setQueue((prev) => {
      const newQueue = [...prev, newItem];
      // Sort by scheduledFor time (items without scheduledFor go to the end)
      return newQueue.sort((a, b) => {
        if (!a.scheduledFor && !b.scheduledFor) return 0;
        if (!a.scheduledFor) return 1;
        if (!b.scheduledFor) return -1;
        return a.scheduledFor - b.scheduledFor;
      });
    });
    return now;
  }, [syncScheduledCreate]);

  const rescheduleQueueItem = useCallback((recipeId: string, addedAt: number, scheduledFor?: number) => {
    const target = queueRef.current.find(
      (item) => item.recipe.id === recipeId && item.addedAt === addedAt
    );
    if (!target) return;

    const clientUpdatedAt = Date.now();
    const next: QueueItem = {
      ...target,
      scheduledFor,
      clientUpdatedAt,
      // Stay pending until the server confirms the new time; the sync effect
      // and the 30s retry loop keep retrying on failure.
      syncStatus: scheduledFor ? 'pending' : undefined,
    };

    if (!scheduledFor && target.scheduledId) {
      const previousScheduledId = target.scheduledId;
      next.scheduledId = undefined;
      next.serverUpdatedAt = undefined;
      void requestScheduledDelete(previousScheduledId);
    }

    setQueue((prev) => sortQueue(prev.map((entry) => (
      entry.recipe.id === recipeId && entry.addedAt === addedAt ? next : entry
    ))));

    // If a sync pass is running, make sure it runs again to pick this up.
    if (syncInFlightRef.current) {
      syncRequestedRef.current = true;
    }
  }, [requestScheduledDelete]);

  const restoreQueueItem = useCallback((item: QueueItem) => {
    setQueue((prev) => {
      const exists = prev.some(
        (entry) => entry.recipe.id === item.recipe.id && entry.addedAt === item.addedAt
      );
      if (exists) return prev;
      // Re-queue scheduled meals so the sync effect recreates them on the server.
      const restored: QueueItem = {
        ...item,
        scheduledId: undefined,
        serverUpdatedAt: undefined,
        clientUpdatedAt: Date.now(),
        syncStatus: item.scheduledFor ? 'pending' : undefined,
      };
      return sortQueue([...prev, restored]);
    });
  }, []);

  const removeFromQueue = useCallback((index: number) => {
    setQueue((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const removeFromQueueById = useCallback((recipeId: string, addedAt: number) => {
    setQueue((prev) => {
      const target = prev.find((item) => item.recipe.id === recipeId && item.addedAt === addedAt);
      const currentUserId = getUserId();
      if (target?.scheduledId && (!target.ownerUserId || target.ownerUserId === currentUserId)) {
        void requestScheduledDelete(target.scheduledId);
      } else if (target?.scheduledFor && !target.scheduledId) {
        pendingCreateDeletesRef.current.add(`${recipeId}-${addedAt}`);
      }
      return prev.filter((item) => !(item.recipe.id === recipeId && item.addedAt === addedAt));
    });
  }, [requestScheduledDelete]);

  const clearQueue = useCallback(() => {
    pendingDeletesRef.current = [];
    pendingCreateDeletesRef.current.clear();
    void AsyncStorage.removeItem(PENDING_DELETES_KEY).catch(() => undefined);
    setQueue([]);
  }, []);

  return (
    <QueueContext.Provider value={{ queue, addToQueue, rescheduleQueueItem, restoreQueueItem, removeFromQueue, removeFromQueueById, clearQueue }}>
      {children}
    </QueueContext.Provider>
  );
}

export function useQueue() {
  const context = useContext(QueueContext);
  if (!context) {
    throw new Error('useQueue must be used within a QueueProvider');
  }
  return context;
}

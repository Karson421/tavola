import {normalizeIngredientKey} from '../utils/groceryKey';
import {Action, desk, useDesktop, useCopy} from '../components/KitchenDesktop';
import React, { useRef, useState, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  FlatList, ScrollView, TextInput,
  TouchableOpacity,
  StyleSheet,
  Platform,
} from 'react-native';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Reanimated, { SharedValue, useAnimatedStyle } from 'react-native-reanimated';
import { Trash, Plus } from 'phosphor-react-native';
import { SymbolView } from 'expo-symbols';
import { useTranslation } from 'react-i18next';
import { Colors, Spacing, BorderRadius, Typography } from '../constants';
import { BlurScreenWrapper, useBlurHeaderHeight } from '../components/BlurScreenWrapper';
import { useBlurTabBarHeight } from '../navigation/BlurTabBar';
import { ClearGroceryBottomSheet } from '../components/ClearGroceryBottomSheet';
import { useGrocery } from '../context/GroceryContext';
import { useToast } from '../context/ToastContext';
import { getIngredientEmoji } from '../utils/ingredientEmoji';
import {
  GROCERY_CATEGORY_ORDER,
  getGroceryCategoryLabel,
  getIngredientCategory,
  type GroceryCategoryKey,
} from '../utils/ingredientCategory';
import type { RootTabParamList } from '../types';
import { hasPendingGroceryQueue, syncGroceryQueue } from '../services/grocerySync';
import { getAuthTokenAsync } from '../services/session';

// 单位转换函数
// 将各种单位转换为标准单位：g（重量）、ml（体积）、piece（计数）
function convertToStandardUnit(quantity: number, unit: string | undefined): { quantity: number; unit: string } {
  if (!unit) {
    return { quantity, unit: '' };
  }

  const normalizedUnit = unit.toLowerCase().trim();

  switch (normalizedUnit) {
    // ========== 体积单位 -> ml ==========
    case 'cup':
    case 'cups':
      // 1 cup = 240 ml
      return { quantity: quantity * 240, unit: 'ml' };

    case 'tbsp':
    case 'tablespoon':
    case 'tablespoons':
      // 1 tbsp = 15 ml
      return { quantity: quantity * 15, unit: 'ml' };

    case 'tsp':
    case 'teaspoon':
    case 'teaspoons':
      // 1 tsp = 5 ml
      return { quantity: quantity * 5, unit: 'ml' };

    case 'ml':
    case 'milliliter':
    case 'milliliters':
    case 'l':
    case 'liter':
    case 'liters':
      // 体积单位统一为 ml
      if (normalizedUnit === 'l' || normalizedUnit === 'liter' || normalizedUnit === 'liters') {
        return { quantity: quantity * 1000, unit: 'ml' };
      }
      return { quantity, unit: 'ml' };

    case 'fl oz':
    case 'fl. oz':
    case 'floz':
    case 'fluid ounce':
    case 'fluid ounces':
      // 1 fl oz = 29.57 ml
      return { quantity: quantity * 29.57, unit: 'ml' };

    case 'pt':
    case 'pint':
    case 'pints':
      // 1 pint = 473.18 ml
      return { quantity: quantity * 473.18, unit: 'ml' };

    case 'qt':
    case 'quart':
    case 'quarts':
      // 1 quart = 946.35 ml
      return { quantity: quantity * 946.35, unit: 'ml' };

    case 'gal':
    case 'gallon':
    case 'gallons':
      // 1 gallon = 3785.41 ml
      return { quantity: quantity * 3785.41, unit: 'ml' };

    case 'pinch':
    case 'pinches':
      // 一小撮，约 0.5 ml
      return { quantity: quantity * 0.5, unit: 'ml' };

    case 'dash':
    case 'dashes':
      // 几滴，约 0.6 ml
      return { quantity: quantity * 0.6, unit: 'ml' };

    case 'drop':
    case 'drops':
      // 1 drop ≈ 0.05 ml
      return { quantity: quantity * 0.05, unit: 'ml' };

    // ========== 重量单位 -> g ==========
    case 'g':
    case 'gram':
    case 'grams':
    case 'kg':
    case 'kilogram':
    case 'kilograms':
      // 重量单位保持不变，但统一为 g
      if (normalizedUnit === 'kg' || normalizedUnit === 'kilogram' || normalizedUnit === 'kilograms') {
        return { quantity: quantity * 1000, unit: 'g' };
      }
      return { quantity, unit: 'g' };

    case 'oz':
    case 'ounce':
    case 'ounces':
      // 1 oz = 28.35 g
      return { quantity: quantity * 28.35, unit: 'g' };

    case 'lb':
    case 'lbs':
    case 'pound':
    case 'pounds':
      // 1 lb = 453.59 g
      return { quantity: quantity * 453.59, unit: 'g' };

    // ========== 计数单位 -> piece ==========
    case 'piece':
    case 'pieces':
    case 'pcs':
    case 'pc':
      // 计数单位保持不变
      return { quantity, unit: 'piece' };

    case 'head':
    case 'heads':
      // 头（如卷心菜、生菜）
      return { quantity, unit: 'piece' };

    case 'clove':
    case 'cloves':
      // 瓣（如大蒜）
      return { quantity, unit: 'piece' };

    case 'stalk':
    case 'stalks':
      // 茎（如芹菜、韭菜）
      return { quantity, unit: 'piece' };

    case 'slice':
    case 'slices':
      // 片
      return { quantity, unit: 'piece' };

    case 'bunch':
    case 'bunches':
      // 束
      return { quantity, unit: 'piece' };

    case 'leaf':
    case 'leaves':
      // 叶
      return { quantity, unit: 'piece' };

    case 'can':
    case 'cans':
      // 罐
      return { quantity, unit: 'piece' };

    case 'package':
    case 'packages':
    case 'pack':
    case 'packs':
      // 包
      return { quantity, unit: 'piece' };

    case 'box':
    case 'boxes':
      // 盒
      return { quantity, unit: 'piece' };

    case 'bag':
    case 'bags':
      // 袋
      return { quantity, unit: 'piece' };

    case 'bottle':
    case 'bottles':
      // 瓶
      return { quantity, unit: 'piece' };

    case 'jar':
    case 'jars':
      // 罐（玻璃罐）
      return { quantity, unit: 'piece' };

    default:
      // 未知单位，保持原样
      return { quantity, unit };
  }
}

// 格式化数量显示，最多保留两位小数
function formatQuantity(quantity: number): string {
  // 如果是整数，直接返回
  if (Number.isInteger(quantity)) {
    return quantity.toString();
  }
  // 保留最多两位小数，去除尾部的0
  const formatted = quantity.toFixed(2);
  return parseFloat(formatted).toString();
}

// 合并后的食材项类型
interface MergedGroceryItem {
  id: string; // 使用第一个原始项的 id 作为主 id
  name: string; // 标准化后的名称
  quantity?: number;
  unit?: string;
  isCompleted: boolean;
  originalIds: string[]; // 所有被合并的原始项的 id
  hasMultipleUnits: boolean; // 是否有多个不同的单位
  unitGroups: { quantity: number; unit: string }[]; // 按单位分组的数量列表
  sources: string[]; // 来源菜谱（本机记录）
}

export function GroceryScreen() {
  const { t, i18n } = useTranslation();
  const desktop = useDesktop();
  const copy = useCopy();
  const navigation = useNavigation<BottomTabNavigationProp<RootTabParamList>>();
  const headerHeight = useBlurHeaderHeight();
  const tabBarHeight = useBlurTabBarHeight();
  const [draft,setDraft]=useState('');
  const [inputFocused,setInputFocused]=useState(false);
  const [hideDone,setHideDone]=useState(false);
  const { items, addToGrocery, toggleItem, removeFromGrocery, clearGrocery, refreshItems, isLoading } = useGrocery();
  const { showToast } = useToast();
  const [isClearSheetVisible, setIsClearSheetVisible] = useState(false);
  const swipeableRefs = useRef<Map<string, SwipeableMethods | null>>(new Map());
  const openSwipeableId = useRef<string | null>(null);
  const suppressNextPressRef = useRef(false);

  // 当页面获得焦点时，先同步待处理的操作，然后刷新数据
  useFocusEffect(
    useCallback(() => {
      let isActive = true;
      const run = async () => {
        try {
          // 检查是否有待同步的操作
          const pendingBeforeSync = await hasPendingGroceryQueue();

          if (pendingBeforeSync) {
            // 获取 token 并同步队列
            try {
              const token = await getAuthTokenAsync();
              await syncGroceryQueue({ token });
            } catch (syncError) {
              // 同步失败（可能是网络问题），但不影响显示本地数据
              if (__DEV__) {
                console.warn('[GroceryScreen] Sync failed (offline?), will use local data:', syncError);
              }
            }
          }

          if (!isActive) return;

          // 刷新数据（会先显示本地数据，然后尝试同步服务器）
          // 即使网络失败，也会保留本地数据
          await refreshItems();
        } catch (error) {
          if (__DEV__) {
            console.error('[GroceryScreen] Focus sync error:', error);
          }
          // 即使同步失败，也尝试刷新数据（会使用本地数据）
          if (isActive) {
            try {
              await refreshItems();
            } catch (refreshError) {
              if (__DEV__) {
                console.error('[GroceryScreen] Refresh also failed:', refreshError);
              }
              // 即使刷新失败，本地数据应该已经显示
            }
          }
        }
      };
      void run();

      return () => {
        isActive = false;
      };
    }, [refreshItems])
  );

  // 合并重复食材的逻辑
  const mergedItems = useMemo(() => {
    const mergedMap = new Map<string, MergedGroceryItem>();

    // if (__DEV__) {
    //   console.log(`[合并] 开始处理 ${items.length} 个食材项`);
    // }

    items.forEach((item) => {
      // Keep the exact name the user added (or the recipe used). Normalize only for merging duplicates.
      const displayName = item.name;
      const mergeKey = normalizeIngredientKey(item.name);

      // 转换单位：cup/tsp/tbsp → ml，g 和 piece 保持不变
      const converted = item.quantity != null && item.unit
        ? convertToStandardUnit(item.quantity, item.unit)
        : { quantity: item.quantity, unit: item.unit || '' };

      // if (__DEV__) {
      //   if (item.unit && converted.unit !== item.unit) {
      //     console.log(`[单位转换] "${item.name}": ${item.quantity} ${item.unit} → ${converted.quantity} ${converted.unit}`);
      //   }
      //   console.log(`[合并] 原始: "${item.name}" -> 标准化: "${standardizedName}" -> 合并key: "${mergeKey}"`);
      // }

      if (mergedMap.has(mergeKey)) {
        const existing = mergedMap.get(mergeKey)!;

        // if (__DEV__) {
        //   console.log(`[合并] ✅ 找到重复项！合并 "${item.name}" (数量: ${converted.quantity} ${converted.unit || ''}) 到 "${existing.name}" (当前数量: ${existing.quantity} ${existing.unit || ''})`);
        // }

        // 检查单位是否相同（使用转换后的单位）
        const sameUnit = existing.unit === converted.unit || (!existing.unit && !converted.unit);

        if (sameUnit && existing.quantity != null && converted.quantity != null) {
          // 单位相同，累加数量（使用转换后的数量）
          // 如果 unitGroups 为空，先初始化（在累加之前）
          if (existing.unitGroups.length === 0 && existing.quantity != null && existing.unit) {
            existing.unitGroups.push({ quantity: existing.quantity, unit: existing.unit });
          }
          // 累加总数量（使用转换后的数量）
          existing.quantity = existing.quantity + converted.quantity;
          // 更新对应单位组的数量（使用转换后的单位）
          const unitGroup = existing.unitGroups.find(g => g.unit === converted.unit || (!g.unit && !converted.unit));
          if (unitGroup) {
            unitGroup.quantity += converted.quantity;
          } else if (converted.quantity != null && converted.unit) {
            existing.unitGroups.push({ quantity: converted.quantity, unit: converted.unit });
          }
        } else if (!sameUnit) {
          // 单位不同，标记为有多个单位，但仍然合并在一起
          existing.hasMultipleUnits = true;
          // 如果 unitGroups 为空，先初始化现有单位
          if (existing.unitGroups.length === 0 && existing.quantity != null && existing.unit) {
            existing.unitGroups.push({ quantity: existing.quantity, unit: existing.unit });
          }
          // 将当前项的单位和数量添加到单位组中（使用转换后的单位）
          if (converted.quantity != null && converted.unit) {
            const existingGroup = existing.unitGroups.find(g => g.unit === converted.unit);
            if (existingGroup) {
              existingGroup.quantity += converted.quantity;
            } else {
              existing.unitGroups.push({ quantity: converted.quantity, unit: converted.unit });
            }
          }
          // 更新主要显示的数量和单位（选择第一个或数量最大的，使用转换后的单位）
          if (converted.quantity != null) {
            if (existing.quantity == null || converted.quantity > existing.quantity) {
              existing.quantity = converted.quantity;
              existing.unit = converted.unit;
            }
          }
          // if (__DEV__) {
          //   console.log(`[合并] 单位不同但合并: "${converted.unit}" (${converted.quantity}) 与 "${existing.unit}" (${existing.quantity})`);
          // }
        } else if (converted.quantity != null && existing.quantity == null) {
          // 如果现有项没有数量，使用当前项的数量（使用转换后的单位）
          existing.quantity = converted.quantity;
          existing.unit = converted.unit;
          if (converted.quantity != null && converted.unit) {
            existing.unitGroups.push({ quantity: converted.quantity, unit: converted.unit });
          }
        }

        // 合并完成状态：只有当所有项都完成时，才显示为完成
        // 如果任何一个项未完成，则显示未完成
        existing.isCompleted = existing.isCompleted && item.isCompleted;

        // 合并来源菜谱
        if (item.sourceRecipe && !existing.sources.includes(item.sourceRecipe)) {
          existing.sources.push(item.sourceRecipe);
        }

        // 添加原始 id
        existing.originalIds.push(item.id);
      } else {
        // 创建新的合并项
        // if (__DEV__) {
        //   console.log(`[合并] ➕ 创建新项: "${displayName}" (key: "${mergeKey}")`);
        // }
        mergedMap.set(mergeKey, {
          id: item.id,
          name: displayName,
          quantity: converted.quantity,
          unit: converted.unit,
          isCompleted: item.isCompleted,
          originalIds: [item.id],
          hasMultipleUnits: false,
          unitGroups: converted.quantity != null && converted.unit
            ? [{ quantity: converted.quantity, unit: converted.unit }]
            : [],
          sources: item.sourceRecipe ? [item.sourceRecipe] : [],
        });
      }
    });

    // if (__DEV__) {
    //   console.log(`[合并] 合并完成: ${items.length} 个原始项 -> ${mergedMap.size} 个合并项`);
    //   mergedMap.forEach((value, key) => {
    //     console.log(`[合并] "${key}": ${value.originalIds.length} 个原始项合并，单位组: ${JSON.stringify(value.unitGroups)}`);
    //   });
    // }

    const result = Array.from(mergedMap.values());
    return result;
  }, [items]);

  const groupedSections = useMemo(() => {
    const buckets = new Map<GroceryCategoryKey, MergedGroceryItem[]>();
    for (const item of mergedItems) {
      const category = getIngredientCategory(item.name);
      const bucket = buckets.get(category);
      if (bucket) bucket.push(item);
      else buckets.set(category, [item]);
    }
    return GROCERY_CATEGORY_ORDER
      .filter((category) => buckets.has(category))
      .map((category) => ({ category, items: buckets.get(category)! }));
  }, [mergedItems]);

  const handleTrashPress = useCallback(() => {
    if (mergedItems.length > 0) {
      setIsClearSheetVisible(true);
    }
  }, [mergedItems.length]);

  const handleClearSheetClose = useCallback(() => {
    setIsClearSheetVisible(false);
  }, []);

  const handleClearGrocery = useCallback(() => {
    clearGrocery();
  }, [clearGrocery]);

  const closeAllSwipeables = (exceptId?: string) => {
    swipeableRefs.current.forEach((ref, id) => {
      if (id !== exceptId && ref) {
        ref.close();
      }
    });
    if (!exceptId) {
      openSwipeableId.current = null;
    }
  };

  const handleItemPress = (mergedItem: MergedGroceryItem) => {
    // Tapping a row while a swipe action was open should only dismiss it.
    if (suppressNextPressRef.current) {
      suppressNextPressRef.current = false;
      return;
    }
    if (openSwipeableId.current) {
      closeAllSwipeables();
      return;
    }
    // 切换所有被合并的原始项的状态
    mergedItem.originalIds.forEach((originalId) => {
      toggleItem(originalId);
    });
  };

  const handleRemoveItem = (mergedItem: MergedGroceryItem) => {
    const originals = items.filter((item) => mergedItem.originalIds.includes(item.id));
    // 删除所有被合并的原始项
    mergedItem.originalIds.forEach((originalId) => {
      void removeFromGrocery(originalId);
    });
    showToast({
      title: copy('Removed from groceries', '已从购物清单移除'),
      subtitle: mergedItem.name,
      emoji: getIngredientEmoji(mergedItem.name) || '🗑️',
      duration: 4500,
      actionLabel: copy('Undo', '撤销'),
      onAction: () => {
        if (originals.length > 0) {
          originals.forEach((original) => {
            void addToGrocery(original.name, original.quantity, original.unit, original.sourceRecipe);
          });
        } else {
          void addToGrocery(mergedItem.name, mergedItem.quantity, mergedItem.unit);
        }
      },
    });
  };

  const RightAction = ({ mergedItem, drag }: { mergedItem: MergedGroceryItem; drag: SharedValue<number> }) => {
    const animatedStyle = useAnimatedStyle(() => ({
      transform: [{ translateX: drag.value + 80 }],
    }));

    return (
      <Reanimated.View style={[styles.deleteActionContainer, animatedStyle]}>
        <TouchableOpacity
          style={styles.deleteAction}
          accessibilityRole="button"
          accessibilityLabel={copy('Remove ', '移除') + mergedItem.name}
          onPress={() => {
            swipeableRefs.current.get(mergedItem.id)?.close();
            handleRemoveItem(mergedItem);
          }}
        >
          {Platform.OS === 'ios' ? (
            <SymbolView name="trash.fill" size={22} tintColor={Colors.surface} />
          ) : (
            <Trash size={22} color={Colors.surface} weight="fill" />
          )}
        </TouchableOpacity>
      </Reanimated.View>
    );
  };

  const renderItem = ({ item, index }: { item: MergedGroceryItem; index: number }) => {
    const emoji = getIngredientEmoji(item.name);
    const isLast = index === mergedItems.length - 1;

    // 格式化数量显示
    let quantityText: string | undefined;
    if (item.hasMultipleUnits && item.unitGroups.length > 0) {
      // 有多个单位，显示所有单位信息
      const unitTexts = item.unitGroups
        .filter(g => g.quantity != null && g.unit)
        .map(g => `${formatQuantity(g.quantity)} ${g.unit}`)
        .join(' + ');
      quantityText = unitTexts || `${item.quantity != null ? formatQuantity(item.quantity) : ''} ${item.unit} (${t('grocery.merged')})`;
    } else if (item.quantity != null && item.unit) {
      // 单一单位
      quantityText = `${formatQuantity(item.quantity)} ${item.unit}`;
    } else if (item.hasMultipleUnits) {
      quantityText = `(${t('grocery.merged')})`;
    }

    if(desktop) return <View style={[desk.row,{paddingVertical:12,borderBottomWidth:1,borderColor:'#e8ece3',alignItems:'center'}]}>
      <TouchableOpacity accessibilityRole="checkbox" aria-checked={item.isCompleted} style={[desk.row,{flex:1,minHeight:44,alignItems:'flex-start'}]} onPress={()=>handleItemPress(item)}>
        <Text style={{color:item.isCompleted?'#215d3b':'#8a9a8c',fontSize:22,lineHeight:26}}>{item.isCompleted?'✓':'○'}</Text>
        <View style={{flex:1,minWidth:0}}>
          <Text style={[desk.text,{textDecorationLine:item.isCompleted?'line-through':'none',color:item.isCompleted?'#7d8f80':'#203e31'}]} numberOfLines={2}>{item.name}</Text>
          {item.sources.length > 0 && (
            <Text style={{fontSize:13,lineHeight:18,color:'#7b8c7d'}} numberOfLines={1}>
              {copy('From','来自')}: {item.sources.join(', ')}
            </Text>
          )}
        </View>
        <Text style={[desk.text,{color:item.isCompleted?'#7d8f80':'#486352'}]}>{quantityText}</Text>
      </TouchableOpacity>
      {item.isCompleted && (
        <TouchableOpacity accessibilityRole="button" onPress={()=>handleItemPress(item)} style={{minHeight:44,justifyContent:'center',paddingHorizontal:14,borderRadius:22,backgroundColor:'#e9ede3'}}>
          <Text style={{fontSize:13,fontWeight:'600',color:'#204938'}}>{copy('Restore','恢复')}</Text>
        </TouchableOpacity>
      )}
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={copy('Remove ','移除')+item.name} style={{minWidth:44,minHeight:44,alignItems:'center',justifyContent:'center'}} onPress={()=>handleRemoveItem(item)}><Trash size={19} color="#637866"/></TouchableOpacity>
    </View>;
    return (
      <ReanimatedSwipeable
        ref={((ref: SwipeableMethods | null) => {
          swipeableRefs.current.set(item.id, ref);
        }) as unknown as React.RefObject<SwipeableMethods>}
        renderRightActions={(_prog, drag) => <RightAction mergedItem={item} drag={drag} />}
        onSwipeableWillOpen={() => {
          closeAllSwipeables(item.id);
          openSwipeableId.current = item.id;
        }}
        onSwipeableClose={() => {
          if (openSwipeableId.current === item.id) {
            openSwipeableId.current = null;
          }
        }}
        overshootRight={false}
        friction={2}
        rightThreshold={40}
      >
        <TouchableOpacity
          accessible
          accessibilityRole="checkbox"
          aria-checked={item.isCompleted}
          activeOpacity={0.85}
          onPress={() => handleItemPress(item)}
          style={styles.itemRow}
        >
            <View style={styles.itemContent}>
              <View style={styles.emojiContainer}>
                <Text style={styles.itemEmoji}>{emoji || '🥣'}</Text>
              </View>
              <View style={styles.itemTextContainer}>
                <Text
                  style={[
                    styles.itemName,
                    item.isCompleted && styles.itemNameCompleted,
                  ]}
                  numberOfLines={1}
                >
                  {item.name}
                </Text>
                {quantityText && (
                  <Text style={[styles.itemQuantity, item.isCompleted && styles.itemQuantityCompleted]}>
                    {quantityText}
                  </Text>
                )}
              </View>
              <View style={styles.checkButton}>
                {Platform.OS === 'ios' ? (
                  <SymbolView
                    name={item.isCompleted ? 'checkmark.circle.fill' : 'circle'}
                    size={24}
                    tintColor={item.isCompleted ? Colors.text : '#CFCFCF'}
                  />
                ) : (
                  <View style={[styles.checkCircle, item.isCompleted && styles.checkCircleCompleted]}>
                    {item.isCompleted && <Text style={styles.checkMark}>✓</Text>}
                  </View>
                )}
              </View>
            </View>
            {!isLast && <View style={styles.divider} />}
        </TouchableOpacity>
      </ReanimatedSwipeable>
    );
  };

  const renderEmpty = () => (
    <View style={styles.emptyState}>
      <Text style={styles.emptyEmoji}>🛒</Text>
      <Text style={styles.emptyTitle}>{t('grocery.empty.title')}</Text>
      <Text style={styles.emptySubtitle}>
        {t('grocery.empty.subtitle')}
      </Text>
      <TouchableOpacity
        accessibilityRole="button"
        style={styles.emptyButton}
        onPress={() => navigation.navigate('Planner')}
        activeOpacity={0.7}
      >
        <Text style={styles.emptyButtonText}>{t('grocery.empty.goToQueue')}</Text>
      </TouchableOpacity>
    </View>
  );

  const handleListTouchStart = () => {
    if (openSwipeableId.current || suppressNextPressRef.current) {
      closeAllSwipeables();
      suppressNextPressRef.current = true;
      setTimeout(() => {
        suppressNextPressRef.current = false;
      }, 400);
    }
  };

  const renderHeaderRight = () => {
    if (mergedItems.length === 0) {
      return null;
    }

    return (
      <TouchableOpacity
        accessibilityLabel={copy('Clear shopping list', '清空购物清单')}
        accessibilityRole="button"
        onPress={handleTrashPress}
        style={styles.headerButton}
      >
        {Platform.OS === 'ios' ? (
          <SymbolView
            name="trash"
            size={22}
            tintColor={Colors.text}
          />
        ) : (
          <Trash
            size={22}
            color={Colors.text}
          />
        )}
      </TouchableOpacity>
    );
  };


  const left = mergedItems.filter(item => !item.isCompleted);
  const submit=()=>{if(draft.trim()){void addToGrocery(draft.trim());setDraft('')}};
  const purchased=mergedItems.length-left.length;
  const controls = (
    <View style={{ gap: desktop ? 20 : 12 }}>
      <View style={{height:5,borderRadius:4,backgroundColor:'#e5e8df',overflow:'hidden'}}>
        <View style={{backgroundColor:'#417550',height:5,width:mergedItems.length ? (100*purchased/mergedItems.length+'%') as `${number}%` : 0}}/>
      </View>
      <View style={{flexDirection:'row',alignItems:'center',gap:8,paddingLeft:16,paddingRight:6,paddingVertical:6,borderWidth:1,borderStyle:'solid',borderColor:inputFocused?'#204938':'#dde4d8',backgroundColor:'#fff',borderRadius:24,shadowColor:'#183e30',shadowOpacity:inputFocused?0.1:0.05,shadowRadius:14,shadowOffset:{width:0,height:4},elevation:2}}>
        <Plus size={18} color={inputFocused?'#204938':'#7a8c7d'} weight="bold"/>
        <TextInput
          accessibilityLabel={copy('Ingredient name', '食材名称')}
          placeholder={desktop ? copy('Add an ingredient — press Enter to add','添加食材，按回车快速加入') : copy('Add an ingredient','添加食材')}
          placeholderTextColor="#607261"
          style={[desk.text,{flex:1,minWidth:0,fontSize:16,color:'#183e30',backgroundColor:'transparent',borderWidth:0,paddingVertical:10,paddingHorizontal:0},Platform.OS==='web'?({outlineStyle:'none'} as any):null]}
          value={draft}
          onChangeText={setDraft}
          onFocus={()=>setInputFocused(true)}
          onBlur={()=>setInputFocused(false)}
          returnKeyType="done"
          onKeyPress={(event:any)=>{
            const native=event?.nativeEvent||{};
            if(Platform.OS==='web'&&native.key==='Enter'&&!native.isComposing){
              event.preventDefault?.();
              submit();
            }
          }}
        />
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={copy('Add ingredient','加入购物清单')}
          onPress={submit}
          disabled={!draft.trim()}
          activeOpacity={0.8}
          style={{flexDirection:'row',alignItems:'center',gap:5,height:44,paddingHorizontal:16,borderRadius:22,backgroundColor:draft.trim()?'#204938':'#dfe6da'}}
        >
          <Text style={{color:draft.trim()?'#fffdf5':'#8c9b8e',fontWeight:'700',fontSize:13}}>{copy('Add','添加')}</Text>
        </TouchableOpacity>
      </View>
      {mergedItems.length>0 && <View style={desk.row}>
        <Text style={[desk.text,{flex:1}]}>{copy('To buy','待购买')} · {left.length}</Text>
        <Action label={hideDone?copy('Show all','显示全部'):copy('Hide purchased','隐藏已购')} onPress={()=>setHideDone(!hideDone)}/>
      </View>}
    </View>
  );

  if (desktop) {
    const visibleSections = groupedSections
      .map(section=>({...section, items: hideDone ? section.items.filter(item=>!item.isCompleted) : section.items}))
      .filter(section=>section.items.length>0);
    return <View style={desk.page}><View style={[desk.inner,{maxWidth:820,gap:20}]}>
      <View style={[desk.row,{justifyContent:'space-between'}]}>
        <Text style={desk.title}>{copy('Groceries','购物清单')}</Text>
        {mergedItems.length>0 && <Text style={desk.text}>{purchased} / {mergedItems.length} {copy('purchased','已购')}</Text>}
      </View>
      {controls}
      <ScrollView style={{flex:1}} contentContainerStyle={{paddingBottom:40,gap:8}}>
        {isLoading && !mergedItems.length && <Text style={desk.text}>{copy('Loading groceries…','正在读取清单…')}</Text>}
        {!isLoading && !mergedItems.length && <View style={{alignItems:'center',paddingTop:48,gap:14}}>
          <Text style={[desk.title,{fontSize:28}]}>{copy('What do you need?','今天需要买些什么？')}</Text>
          <Text style={desk.text}>{copy('Type an ingredient above or add a recipe’s ingredients in one go.','直接输入食材，或从食谱一次加入所需食材。')}</Text>
          <Action label={copy('Browse recipes','浏览食谱')} onPress={()=>navigation.navigate('Discover')}/>
        </View>}
        {mergedItems.length>0 && visibleSections.length===0 && <View style={{alignItems:'center',paddingTop:48,gap:14}}>
          <Text style={[desk.title,{fontSize:28}]}>{copy('All done.','全部购齐。')}</Text>
          <Text style={desk.text}>{copy('Everything on your list is checked off.','所有食材已勾选。')}</Text>
          <Action label={copy('Show all','显示全部')} onPress={()=>setHideDone(false)}/>
        </View>}
        {visibleSections.map(section=>(
          <View key={section.category} style={[desk.panel,{padding:20,gap:6}]}>
            <View style={[desk.row,{justifyContent:'space-between'}]}>
              <Text style={{fontFamily:'Georgia, serif',fontSize:22,color:'#183e30'}}>
                {getGroceryCategoryLabel(section.category, i18n.language)}
              </Text>
              <Text style={{color:'#6a7c6c',fontSize:13}}>
                {section.items.filter(item=>!item.isCompleted).length} / {section.items.length} {copy('to buy','待购')}
              </Text>
            </View>
            {section.items.map(item=><View key={item.id}>{renderItem({item,index:0})}</View>)}
          </View>
        ))}
      </ScrollView>
    </View></View>
  }

  return (
    <>
      <BlurScreenWrapper title={t('navigation.tabs.groceries')} headerRight={renderHeaderRight()}>
        <View style={{ flex: 1 }} onTouchStart={handleListTouchStart}>
          {Platform.OS === 'web' ? (
            <FlatList
              style={{ backgroundColor: '#faf9f4' }}
              contentContainerStyle={{ paddingTop: headerHeight + 16, paddingBottom: tabBarHeight + 24 }}
              data={hideDone ? left : mergedItems}
              keyExtractor={item => item.id}
              renderItem={renderItem}
              keyboardShouldPersistTaps="handled"
              onScrollBeginDrag={() => closeAllSwipeables()}
              ListHeaderComponent={<View style={{ paddingHorizontal: 16, paddingBottom: 10 }}>{controls}</View>}
              ListEmptyComponent={
                <Text style={[desk.text, { padding: 24, textAlign: 'center' }]}>
                  {isLoading ? copy('Loading groceries…','正在读取清单…')
                    : mergedItems.length ? copy('Everything is bought.','已全部购买。')
                    : copy('Add an ingredient above or start with a recipe.','在上方添加食材，或从食谱加入食材。')}
                </Text>
              }
            />
          ) : mergedItems.length === 0 ? (
            <View style={[styles.emptyContainer, { paddingTop: headerHeight, paddingBottom: tabBarHeight }]}>
              {renderEmpty()}
            </View>
          ) : (
            <FlatList
              data={mergedItems}
              keyExtractor={(item) => item.id}
              renderItem={renderItem}
              scrollEnabled={true}
              onScrollBeginDrag={() => closeAllSwipeables()}
              contentContainerStyle={[
                styles.listContent,
                { paddingTop: headerHeight, paddingBottom: tabBarHeight },
              ]}
            />
          )}
        </View>
      </BlurScreenWrapper>
      <ClearGroceryBottomSheet
        isVisible={isClearSheetVisible}
        itemCount={mergedItems.length}
        onClose={handleClearSheetClose}
        onClear={handleClearGrocery}
      />
    </>
  );
}

const styles = StyleSheet.create({
  headerButton: {
    padding: Spacing.xs,
  },
  listContent: {},
  emptyContainer: {
    flex: 1,
    paddingHorizontal: Spacing.md,
  },
  itemRow: {
    backgroundColor: Platform.OS === 'web' ? '#faf9f4' : Colors.background,
  },
  itemContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.md,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: Colors.border,
    marginHorizontal: Spacing.md,
  },
  deleteActionContainer: {
    width: 80,
  },
  deleteAction: {
    flex: 1,
    backgroundColor: '#FF3B30',
    justifyContent: 'center',
    alignItems: 'center',
  },
  emojiContainer: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Platform.OS === 'web' ? '#e9eee4' : '#E5E5EA',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: Spacing.sm,
  },
  itemEmoji: {
    fontSize: 18,
  },
  itemTextContainer: {
    flex: 1,
    justifyContent: 'center',
  },
  itemName: {
    ...Typography.callout,
    color: Colors.text,
    fontWeight: '500',
  },
  itemNameCompleted: {
    color: Colors.textSecondary,
    textDecorationLine: Platform.OS === 'web' ? 'line-through' : 'none',
  },
  itemQuantity: {
    ...Typography.footnote,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  itemQuantityCompleted: {},
  checkButton: {
    padding: Spacing.xs,
  },
  checkCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#CFCFCF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkCircleCompleted: {
    backgroundColor: Platform.OS === 'web' ? '#204938' : Colors.text,
    borderColor: Platform.OS === 'web' ? '#204938' : Colors.text,
  },
  checkMark: {
    color: Colors.surface,
    fontSize: 14,
    fontWeight: '700',
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.xl,
    marginTop: -Spacing.xl * 2,
  },
  emptyEmoji: {
    fontSize: 56,
    marginBottom: Spacing.md,
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: Colors.text,
    marginBottom: Spacing.xs,
  },
  emptySubtitle: {
    ...Typography.callout,
    color: '#AEAEB2',
    textAlign: 'center',
    marginBottom: Spacing.lg,
  },
  emptyButton: {
    backgroundColor: Colors.text,
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.sm + 4,
    borderRadius: BorderRadius.round,
  },
  emptyButtonText: {
    ...Typography.body,
    fontWeight: '600',
    color: Colors.surface,
  },
});

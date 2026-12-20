import React, { useCallback, useRef, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Modal,
  Platform,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import BottomSheet, { BottomSheetScrollView, BottomSheetBackdrop } from '@gorhom/bottom-sheet';
import type { BottomSheetBackdropProps } from '@gorhom/bottom-sheet';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import Reanimated, { SharedValue, useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SymbolView } from 'expo-symbols';
import { Trash } from 'phosphor-react-native';
import { Colors, Spacing, BorderRadius, Typography } from '../constants';
import { getIngredientEmoji } from '../utils/ingredientEmoji';

interface GroceryItem {
  name: string;
  quantity?: number;
  unit?: string;
  emoji?: string;
}

interface GroceryReviewBottomSheetProps {
  isVisible: boolean;
  items: GroceryItem[];
  onClose: () => void;
  onConfirm: (items: GroceryItem[]) => void;
  onRemoveItem: (index: number) => void;
}

export function GroceryReviewBottomSheet({
  isVisible,
  items,
  onClose,
  onConfirm,
  onRemoveItem,
}: GroceryReviewBottomSheetProps) {
  const bottomSheetRef = useRef<BottomSheet>(null);
  const insets = useSafeAreaInsets();
  const swipeableRefs = useRef<Map<number, SwipeableMethods | null>>(new Map());
  const openSwipeableIndex = useRef<number | null>(null);

  useEffect(() => {
    if (isVisible) {
      bottomSheetRef.current?.expand();
    } else {
      bottomSheetRef.current?.close();
    }
  }, [isVisible]);

  const handleSheetChanges = useCallback(
    (index: number) => {
      if (index === -1) {
        onClose();
      }
    },
    [onClose]
  );

  const renderBackdrop = useCallback(
    (props: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop {...props} disappearsOnIndex={-1} appearsOnIndex={0} opacity={0.5} />
    ),
    []
  );

  const closeAllSwipeables = useCallback((exceptIndex?: number) => {
    swipeableRefs.current.forEach((ref, index) => {
      if (index !== exceptIndex && ref) {
        ref.close();
      }
    });
    if (exceptIndex === undefined) {
      openSwipeableIndex.current = null;
    }
  }, []);

  const handleRemove = useCallback((index: number) => {
    swipeableRefs.current.get(index)?.close();
    onRemoveItem(index);
  }, [onRemoveItem]);

  const RightAction = ({ index, drag }: { index: number; drag: SharedValue<number> }) => {
    const animatedStyle = useAnimatedStyle(() => ({
      transform: [{ translateX: drag.value + 80 }],
    }));

    return (
      <Reanimated.View style={[styles.deleteActionContainer, animatedStyle]}>
        <TouchableOpacity
          style={styles.deleteAction}
          accessibilityRole="button"
          accessibilityLabel={`Remove ${items[index]?.name ?? 'item'}`}
          onPress={() => handleRemove(index)}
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

  return (
    <Modal
      visible={isVisible}
      transparent
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <GestureHandlerRootView style={styles.modalContainer}>
        <BottomSheet
          ref={bottomSheetRef}
          index={0}
          enableDynamicSizing
          maxDynamicContentSize={500}
          onChange={handleSheetChanges}
          backdropComponent={renderBackdrop}
          enablePanDownToClose
          enableOverDrag={false}
          handleIndicatorStyle={styles.handleIndicator}
          backgroundStyle={styles.bottomSheetBackground}
        >
          <BottomSheetScrollView
            contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom || Spacing.md }]}
            showsVerticalScrollIndicator={false}
          >
            {items.map((item, idx) => {
              const isLast = idx === items.length - 1;

              return (
                <ReanimatedSwipeable
                  key={idx}
                  ref={((ref: SwipeableMethods | null) => {
                    swipeableRefs.current.set(idx, ref);
                  }) as unknown as React.RefObject<SwipeableMethods>}
                  renderRightActions={(_prog, drag) => <RightAction index={idx} drag={drag} />}
                  onSwipeableWillOpen={() => {
                    closeAllSwipeables(idx);
                    openSwipeableIndex.current = idx;
                  }}
                  onSwipeableClose={() => {
                    if (openSwipeableIndex.current === idx) {
                      openSwipeableIndex.current = null;
                    }
                  }}
                  overshootRight={false}
                  friction={2}
                  rightThreshold={40}
                >
                  <View style={styles.itemRow}>
                    <View style={styles.itemContent}>
                      <View style={styles.itemEmoji}>
                        <Text style={styles.itemEmojiText}>
                          {item.emoji || getIngredientEmoji(item.name) || '🥬'}
                        </Text>
                      </View>
                      <View style={styles.itemInfo}>
                        <Text style={styles.itemName}>{item.name}</Text>
                        {item.quantity && item.unit && (
                          <Text style={styles.itemQuantity}>
                            {item.quantity} {item.unit}
                          </Text>
                        )}
                      </View>
                    </View>
                    {!isLast && <View style={styles.divider} />}
                  </View>
                </ReanimatedSwipeable>
              );
            })}
          </BottomSheetScrollView>
        </BottomSheet>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalContainer: {
    flex: 1,
  },
  bottomSheetBackground: {
    backgroundColor: Colors.background,
    borderRadius: BorderRadius.xl,
  },
  handleIndicator: {
    backgroundColor: Colors.border,
    width: 36,
  },
  listContent: {
    paddingVertical: Spacing.sm,
  },
  itemRow: {
    backgroundColor: Colors.background,
  },
  itemContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: Spacing.lg,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: Colors.border,
    marginHorizontal: Spacing.lg,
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
  itemEmoji: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#F2F2F7',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  itemEmojiText: {
    fontSize: 22,
  },
  itemInfo: {
    flex: 1,
  },
  itemName: {
    fontSize: 16,
    fontWeight: '500',
    color: Colors.text,
  },
  itemQuantity: {
    fontSize: 14,
    color: Colors.textSecondary,
    marginTop: 2,
  },
});

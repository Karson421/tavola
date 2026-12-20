import React, { useCallback, useMemo, useRef, useEffect } from 'react';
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { SymbolView } from 'expo-symbols';
import { CheckCircle } from 'phosphor-react-native';
import { Circle } from 'lucide-react-native';
import { Colors, Spacing, BorderRadius, Typography } from '../constants';

const PORTION_OPTIONS = [1, 2, 4, 6, 8];

interface PortionBottomSheetProps {
  isVisible: boolean;
  currentPortions: number;
  onClose: () => void;
  onSelect: (portions: number) => void;
}

export function PortionBottomSheet({
  isVisible,
  currentPortions,
  onClose,
  onSelect,
}: PortionBottomSheetProps) {
  const bottomSheetRef = useRef<BottomSheet>(null);
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();

  // No snap points needed - using dynamic sizing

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

  const handleSelect = useCallback((portions: number) => {
    onSelect(portions);
    onClose();
  }, [onSelect, onClose]);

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
          onChange={handleSheetChanges}
          backdropComponent={renderBackdrop}
          enablePanDownToClose
          enableOverDrag={false}
          handleIndicatorStyle={styles.handleIndicator}
          backgroundStyle={styles.bottomSheetBackground}
        >
          <BottomSheetScrollView
            contentContainerStyle={[styles.contentContainer, { paddingBottom: insets.bottom || Spacing.md }]}
            scrollEnabled={false}
          >
            <Text style={styles.title} accessibilityRole="header">{t('recipes.portionSheet.amount')}</Text>

            <View style={styles.optionsContainer}>
              {PORTION_OPTIONS.map((portions, index) => {
                const isSelected = portions === currentPortions;
                const isLast = index === PORTION_OPTIONS.length - 1;

                return (
                  <TouchableOpacity
                    key={portions}
                    style={[styles.optionRow, isLast && styles.optionRowLast]}
                    onPress={() => handleSelect(portions)}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                  >
                    <Text style={styles.optionText}>
                      {t(portions === 1 ? 'recipes.portionSheet.one' : 'recipes.portionSheet.many', { count: portions })}
                    </Text>
                    <View style={styles.radioContainer}>
                      {isSelected ? (
                        Platform.OS === 'ios' ? (
                          <SymbolView name="checkmark.circle.fill" size={24} tintColor={Colors.text} />
                        ) : (
                          <CheckCircle size={24} color={Colors.text} weight="fill" />
                        )
                      ) : (
                        Platform.OS === 'ios' ? (
                          <SymbolView name="circle" size={24} tintColor={Colors.border} />
                        ) : (
                          <Circle size={24} color={Colors.border} />
                        )
                      )}
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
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
  contentContainer: {
    flexGrow: 1,
    paddingHorizontal: Spacing.lg,
  },
  title: {
    color: Colors.text,
    ...Typography.largeTitle,
    marginTop: Spacing.sm,
    marginBottom: Spacing.md,
  },
  optionsContainer: {
    marginTop: Spacing.sm,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: Spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.border,
  },
  optionRowLast: {
    borderBottomWidth: 0,
  },
  optionText: {
    color: Colors.text,
    fontSize: 17,
    fontWeight: '500',
  },
  radioContainer: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

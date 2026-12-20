import React from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmationBottomSheet } from './ConfirmationBottomSheet';

interface ClearGroceryBottomSheetProps {
  isVisible: boolean;
  itemCount: number;
  onClose: () => void;
  onClear: () => void;
}

export function ClearGroceryBottomSheet({
  isVisible,
  itemCount,
  onClose,
  onClear,
}: ClearGroceryBottomSheetProps) {
  const { t } = useTranslation();
  return (
    <ConfirmationBottomSheet
      isVisible={isVisible}
      title={t('grocery.clearTitle')}
      subtitle={t(itemCount === 1 ? 'grocery.clearSubtitleOne' : 'grocery.clearSubtitleMany', { count: itemCount })}
      confirmButtonText={t('grocery.clearConfirm')}
      onClose={onClose}
      onConfirm={onClear}
    />
  );
}

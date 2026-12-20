import React from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmationBottomSheet } from './ConfirmationBottomSheet';

interface AddIngredientsBottomSheetProps {
    isVisible: boolean;
    ingredientCount: number;
    onClose: () => void;
    onAdd: () => void;
}

export function AddIngredientsBottomSheet({
    isVisible,
    ingredientCount,
    onClose,
    onAdd,
}: AddIngredientsBottomSheetProps) {
    const { t } = useTranslation();
    return (
        <ConfirmationBottomSheet
            isVisible={isVisible}
            title={t('grocery.addIngredientsTitle')}
            subtitle={t(ingredientCount === 1 ? 'grocery.addIngredientsSubtitleOne' : 'grocery.addIngredientsSubtitleMany', { count: ingredientCount })}
            confirmButtonText={t('grocery.addToGroceriesConfirm')}
            onClose={onClose}
            onConfirm={onAdd}
        />
    );
}

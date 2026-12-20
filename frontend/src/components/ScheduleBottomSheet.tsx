import React, { useCallback, useMemo, useRef, useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Modal,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import BottomSheet, { BottomSheetScrollView, BottomSheetBackdrop } from '@gorhom/bottom-sheet';
import type { BottomSheetBackdropProps } from '@gorhom/bottom-sheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import WheelPicker from '@quidone/react-native-wheel-picker';
import { useTranslation } from 'react-i18next';
import { Colors, Spacing, BorderRadius, Typography } from '../constants';

const ITEM_HEIGHT = 48;

// Format date as "Fri 2 Jun" (en) or "6月2日 周五" (zh)
function formatDateLabel(date: Date, locale: string, isZh: boolean): string {
  const weekday = date.toLocaleDateString(locale, { weekday: 'short' });
  if (isZh) {
    return `${date.getMonth() + 1}月${date.getDate()}日 ${weekday}`;
  }
  const day = date.getDate();
  const month = date.toLocaleDateString(locale, { month: 'short' });
  return `${weekday} ${day} ${month}`;
}

// Generate date options for the next 30 days
function generateDateOptions(
  locale: string,
  isZh: boolean,
  todayLabel: string,
  tomorrowLabel: string
): { label: string; value: Date }[] {
  const options: { label: string; value: Date }[] = [];
  const today = new Date();

  for (let i = 0; i < 30; i++) {
    const date = new Date(today);
    date.setDate(today.getDate() + i);

    let label: string;
    if (i === 0) {
      label = todayLabel;
    } else if (i === 1) {
      label = tomorrowLabel;
    } else {
      label = formatDateLabel(date, locale, isZh);
    }

    options.push({ label, value: date });
  }

  return options;
}

// Generate hour options (1-12)
function generateHourOptions(): { value: number; label: string }[] {
  return Array.from({ length: 12 }, (_, i) => ({
    value: i,
    label: String(i + 1),
  }));
}

// Generate minute options (00-59)
function generateMinuteOptions(): { value: number; label: string }[] {
  return Array.from({ length: 60 }, (_, i) => ({
    value: i,
    label: String(i).padStart(2, '0'),
  }));
}

interface ScheduleBottomSheetProps {
  isVisible: boolean;
  onClose: () => void;
  onSchedule: (date: Date, isImmediate: boolean) => void;
}

export function ScheduleBottomSheet({ isVisible, onClose, onSchedule }: ScheduleBottomSheetProps) {
  const bottomSheetRef = useRef<BottomSheet>(null);
  const insets = useSafeAreaInsets();
  const { t, i18n } = useTranslation();
  const isZh = i18n.language.startsWith('zh');
  const locale = isZh ? 'zh-CN' : 'en-NZ';

  const dateOptions = useMemo(
    () =>
      generateDateOptions(
        locale,
        isZh,
        t('queue.schedule.today'),
        t('queue.schedule.tomorrow')
      ),
    [locale, isZh, t]
  );
  const hourOptions = useMemo(() => generateHourOptions(), []);
  const minuteOptions = useMemo(() => generateMinuteOptions(), []);
  const ampmOptions = useMemo(() => [
    { value: 0, label: t('queue.schedule.am') },
    { value: 1, label: t('queue.schedule.pm') },
  ], [t]);

  // Get current time for initial state
  const now = new Date();
  const currentHour = now.getHours();
  const currentMinute = now.getMinutes();

  const [selectedDateIndex, setSelectedDateIndex] = useState(0);
  const [selectedHourIndex, setSelectedHourIndex] = useState(
    currentHour === 0 ? 11 : currentHour > 12 ? currentHour - 13 : currentHour - 1
  );
  const [selectedMinuteIndex, setSelectedMinuteIndex] = useState(currentMinute);
  const [selectedAmPmIndex, setSelectedAmPmIndex] = useState(currentHour >= 12 ? 1 : 0);

  const snapPoints = useMemo(() => ['40%'], []);

  // Calculate selected 24-hour format
  const getSelected24Hour = useCallback(() => {
    const hour12 = selectedHourIndex + 1;
    if (selectedAmPmIndex === 0) {
      // AM: 12 AM = 0, 1-11 AM = 1-11
      return hour12 === 12 ? 0 : hour12;
    } else {
      // PM: 12 PM = 12, 1-11 PM = 13-23
      return hour12 === 12 ? 12 : hour12 + 12;
    }
  }, [selectedHourIndex, selectedAmPmIndex]);

  // Check if selected time is in the past (only for Today)
  const isTimeInPast = useMemo(() => {
    if (selectedDateIndex !== 0) return false;
    const now = new Date();
    const selectedHour24 = getSelected24Hour();
    if (selectedHour24 < now.getHours()) return true;
    if (selectedHour24 === now.getHours() && selectedMinuteIndex < now.getMinutes()) return true;
    return false;
  }, [selectedDateIndex, getSelected24Hour, selectedMinuteIndex]);

  // Check if selected time is approximately now (within same minute)
  const isNow = useMemo(() => {
    if (selectedDateIndex !== 0) return false;
    const now = new Date();
    const selectedHour24 = getSelected24Hour();
    return selectedHour24 === now.getHours() && selectedMinuteIndex === now.getMinutes();
  }, [selectedDateIndex, getSelected24Hour, selectedMinuteIndex]);

  // Format time for button text (e.g., "3:30 PM" / "下午3:30")
  const formatTime = useCallback(() => {
    const hour12 = selectedHourIndex + 1;
    const minute = String(selectedMinuteIndex).padStart(2, '0');
    const ampm = selectedAmPmIndex === 0
      ? t('queue.schedule.am')
      : t('queue.schedule.pm');
    if (isZh) return `${ampm}${hour12}:${minute}`;
    return `${hour12}:${minute} ${ampm}`;
  }, [selectedHourIndex, selectedMinuteIndex, selectedAmPmIndex, t, isZh]);

  // Get button text
  const buttonText = useMemo(() => {
    if (isNow || isTimeInPast) return t('queue.schedule.cookNow');
    const time = formatTime();
    if (selectedDateIndex === 0) {
      return t('queue.schedule.startToday', { time });
    }
    if (selectedDateIndex === 1) {
      return t('queue.schedule.startTomorrow', { time });
    }
    const dateLabel = formatDateLabel(dateOptions[selectedDateIndex].value, locale, isZh);
    return t('queue.schedule.startOn', { date: dateLabel, time });
  }, [isNow, isTimeInPast, selectedDateIndex, dateOptions, formatTime, t, locale, isZh]);

  // Convert date options to wheel picker format
  const datePickerData = useMemo(() =>
    dateOptions.map((d, index) => ({ value: index, label: d.label })),
    [dateOptions]
  );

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

  const handleSchedule = useCallback(() => {
    // If time is in the past or now, cook immediately
    const isImmediate = isTimeInPast || isNow;

    if (isImmediate) {
      onSchedule(new Date(), true);
      onClose();
      return;
    }

    const selectedDate = new Date(dateOptions[selectedDateIndex].value);
    selectedDate.setHours(getSelected24Hour(), selectedMinuteIndex, 0, 0);
    onSchedule(selectedDate, false);
    onClose();
  }, [dateOptions, selectedDateIndex, getSelected24Hour, selectedMinuteIndex, isTimeInPast, isNow, onSchedule, onClose]);

  const renderPickerItem = useCallback(({ item }: { item: { value: number; label: string } }) => (
    <Text style={styles.wheelItemText}>{item.label}</Text>
  ), []);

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
          snapPoints={snapPoints}
          enableDynamicSizing={false}
          onChange={handleSheetChanges}
          backdropComponent={renderBackdrop}
          enablePanDownToClose
          enableOverDrag={false}
          enableContentPanningGesture={false}
          handleIndicatorStyle={styles.handleIndicator}
          backgroundStyle={styles.bottomSheetBackground}
        >
          <BottomSheetScrollView
              contentContainerStyle={[styles.contentContainer, { paddingBottom: insets.bottom || Spacing.md }]}
              scrollEnabled={false}
            >
              <Text style={styles.title} accessibilityRole="header">{t('queue.schedule.readyBy')}</Text>

              <View style={styles.pickersCenterWrapper}>
                <View style={styles.pickersContainer}>
              {/* Date Picker */}
              <WheelPicker
                data={datePickerData}
                value={selectedDateIndex}
                onValueChanged={({ item }) => setSelectedDateIndex(item.value)}
                itemHeight={ITEM_HEIGHT}
                width={140}
                visibleItemCount={3}
                renderItem={renderPickerItem}
                itemTextStyle={styles.wheelItemText}
                renderOverlay={() => null}
              />

              {/* Time Pickers */}
              <View style={styles.timePickersContainer}>
                <WheelPicker
                  data={hourOptions}
                  value={selectedHourIndex}
                  onValueChanged={({ item }) => setSelectedHourIndex(item.value)}
                  itemHeight={ITEM_HEIGHT}
                  width={44}
                  visibleItemCount={3}
                  renderItem={renderPickerItem}
                  itemTextStyle={styles.wheelItemText}
                  renderOverlay={() => null}
                />
                <WheelPicker
                  data={minuteOptions}
                  value={selectedMinuteIndex}
                  onValueChanged={({ item }) => setSelectedMinuteIndex(item.value)}
                  itemHeight={ITEM_HEIGHT}
                  width={44}
                  visibleItemCount={3}
                  renderItem={renderPickerItem}
                  itemTextStyle={styles.wheelItemText}
                  renderOverlay={() => null}
                />
                <WheelPicker
                  data={ampmOptions}
                  value={selectedAmPmIndex}
                  onValueChanged={({ item }) => setSelectedAmPmIndex(item.value)}
                  itemHeight={ITEM_HEIGHT}
                  width={50}
                  visibleItemCount={3}
                  renderItem={renderPickerItem}
                  itemTextStyle={styles.wheelItemText}
                  renderOverlay={() => null}
                />
              </View>
                </View>
              </View>

              <TouchableOpacity
              accessibilityRole="button"
              style={styles.cookNowButton}
              onPress={handleSchedule}
              activeOpacity={0.8}
            >
              <Text style={styles.cookNowText}>{buttonText}</Text>
            </TouchableOpacity>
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
  pickersCenterWrapper: {
    flex: 1,
    justifyContent: 'center',
  },
  title: {
    color: Colors.text,
    ...Typography.largeTitle,
    marginTop: Spacing.sm,
    marginBottom: Spacing.md,
  },
  pickersContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  timePickersContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  wheelItemText: {
    color: Colors.text,
    fontSize: 20,
    fontWeight: '500',
  },
  cookNowButton: {
    backgroundColor: Colors.text,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cookNowText: {
    color: Colors.surface,
    fontSize: 17,
    fontWeight: '600',
  },
});

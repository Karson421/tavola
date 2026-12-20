import React, { useEffect, useCallback, useRef } from 'react';
import { View, Text, StyleSheet, Platform, TouchableOpacity } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  runOnJS,
  Easing,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { SymbolView } from 'expo-symbols';
import { CalendarCheck, CheckCircle, ListBullets, Heart } from 'phosphor-react-native';
import { Colors, Spacing, BorderRadius, Typography } from '../constants';

interface ToastItemProps {
  id: string;
  title: string;
  subtitle?: string;
  icon?: 'calendar' | 'check' | 'queue' | 'heart';
  emoji?: string;
  duration?: number;
  actionLabel?: string;
  onAction?: () => void;
  zIndex: number;
  onHide: (id: string) => void;
}

function ToastItem({
  id,
  title,
  subtitle,
  icon = 'calendar',
  emoji,
  duration = 2500,
  actionLabel,
  onAction,
  zIndex,
  onHide,
}: ToastItemProps) {
  const insets = useSafeAreaInsets();
  const translateY = useSharedValue(-100);
  const opacity = useSharedValue(0);
  const hideTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const hide = useCallback(() => {
    onHide(id);
  }, [onHide, id]);

  const animateOut = useCallback(() => {
    translateY.value = withTiming(-100, { duration: 250 }, (finished) => {
      if (finished) {
        runOnJS(hide)();
      }
    });
    opacity.value = withTiming(0, { duration: 250 });
  }, [translateY, opacity, hide]);

  const scheduleHide = useCallback(() => {
    if (hideTimeoutRef.current) {
      clearTimeout(hideTimeoutRef.current);
    }
    hideTimeoutRef.current = setTimeout(() => {
      animateOut();
    }, duration);
  }, [duration, animateOut]);

  const cancelHide = useCallback(() => {
    if (hideTimeoutRef.current) {
      clearTimeout(hideTimeoutRef.current);
      hideTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => {
    // Reset to start position
    translateY.value = -100;
    opacity.value = 0;

    // Animate in
    translateY.value = withTiming(0, {
      duration: 300,
      easing: Easing.out(Easing.back(1.5)),
    });
    opacity.value = withTiming(1, { duration: 200 });

    // Schedule auto hide
    scheduleHide();

    return () => {
      cancelHide();
    };
  }, [translateY, opacity, scheduleHide, cancelHide]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
    opacity: opacity.value,
  }));

  const renderIcon = () => {
    if (emoji) {
      return <Text style={styles.emojiIcon}>{emoji}</Text>;
    }
    if (Platform.OS === 'ios') {
      switch (icon) {
        case 'calendar':
          return <SymbolView name="calendar.badge.clock" size={24} tintColor="#FFBB38" />;
        case 'check':
          return <SymbolView name="checkmark.circle.fill" size={24} tintColor="#0ECD87" />;
        case 'queue':
          return <SymbolView name="list.bullet" size={24} tintColor="#FFBB38" />;
        case 'heart':
          return <SymbolView name="heart.fill" size={24} tintColor="#FF3B30" />;
        default:
          return <SymbolView name="calendar.badge.clock" size={24} tintColor="#FFBB38" />;
      }
    } else {
      switch (icon) {
        case 'check':
          return <CheckCircle size={24} color="#0ECD87" weight="fill" />;
        case 'queue':
          return <ListBullets size={24} color="#FFBB38" weight="fill" />;
        case 'heart':
          return <Heart size={24} color="#FF3B30" weight="fill" />;
        default:
          return <CalendarCheck size={24} color="#FFBB38" weight="fill" />;
      }
    }
  };

  return (
    <Animated.View
      style={[
        styles.container,
        { top: insets.top + Spacing.sm, zIndex },
        animatedStyle,
      ]}
    >
      <BlurView intensity={60} tint="light" style={styles.blurContainer}>
        <View style={styles.content}>
          <View style={styles.iconContainer}>{renderIcon()}</View>
          <View style={styles.textContainer}>
            <Text style={styles.title}>{title}</Text>
            {subtitle && <Text style={styles.subtitle}>{subtitle}</Text>}
          </View>
          {actionLabel && onAction ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={actionLabel}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={styles.actionButton}
              onPress={() => {
                cancelHide();
                onAction();
                hide();
              }}
            >
              <Text style={styles.actionLabel}>{actionLabel}</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </BlurView>
    </Animated.View>
  );
}

export interface ToastData {
  id: string;
  title: string;
  subtitle?: string;
  icon?: 'calendar' | 'check' | 'queue' | 'heart';
  emoji?: string;
  duration?: number;
  actionLabel?: string;
  onAction?: () => void;
}

interface ToastContainerProps {
  toasts: ToastData[];
  onHide: (id: string) => void;
}

export function ToastContainer({ toasts, onHide }: ToastContainerProps) {
  if (toasts.length === 0) return null;

  // Use FullWindowOverlay on iOS to render above all screens including fullscreen modals
  // On Android, use a regular View with high zIndex
  const content = (
    <View style={styles.overlay} pointerEvents="box-none">
      {toasts.map((toast, index) => (
        <ToastItem
          key={toast.id}
          id={toast.id}
          title={toast.title}
          subtitle={toast.subtitle}
          icon={toast.icon}
          emoji={toast.emoji}
          duration={toast.duration}
          actionLabel={toast.actionLabel}
          onAction={toast.onAction}
          zIndex={index}
          onHide={onHide}
        />
      ))}
    </View>
  );

  if (Platform.OS === 'ios') {
    return <FullWindowOverlay>{content}</FullWindowOverlay>;
  }

  return content;
}

// Keep the old Toast export for backwards compatibility if needed
interface ToastProps {
  visible: boolean;
  title: string;
  subtitle?: string;
  icon?: 'calendar' | 'check' | 'queue' | 'heart';
  duration?: number;
  onHide: () => void;
}

export function Toast({
  visible,
  title,
  subtitle,
  icon = 'calendar',
  duration = 2500,
  onHide,
}: ToastProps) {
  const insets = useSafeAreaInsets();
  const translateY = useSharedValue(-100);
  const opacity = useSharedValue(0);
  const hideTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const hide = useCallback(() => {
    onHide();
  }, [onHide]);

  const animateOut = useCallback(() => {
    translateY.value = withTiming(-100, { duration: 250 }, (finished) => {
      if (finished) {
        runOnJS(hide)();
      }
    });
    opacity.value = withTiming(0, { duration: 250 });
  }, [translateY, opacity, hide]);

  const scheduleHide = useCallback(() => {
    if (hideTimeoutRef.current) {
      clearTimeout(hideTimeoutRef.current);
    }
    hideTimeoutRef.current = setTimeout(() => {
      animateOut();
    }, duration);
  }, [duration, animateOut]);

  const cancelHide = useCallback(() => {
    if (hideTimeoutRef.current) {
      clearTimeout(hideTimeoutRef.current);
      hideTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (visible) {
      // Reset to start position
      translateY.value = -100;
      opacity.value = 0;

      // Animate in
      translateY.value = withTiming(0, {
        duration: 300,
        easing: Easing.out(Easing.back(1.5)),
      });
      opacity.value = withTiming(1, { duration: 200 });

      // Schedule auto hide
      scheduleHide();
    }

    return () => {
      cancelHide();
    };
  }, [visible, translateY, opacity, scheduleHide, cancelHide]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
    opacity: opacity.value,
  }));

  const renderIcon = () => {
    if (Platform.OS === 'ios') {
      switch (icon) {
        case 'calendar':
          return <SymbolView name="calendar.badge.clock" size={24} tintColor="#FFBB38" />;
        case 'check':
          return <SymbolView name="checkmark.circle.fill" size={24} tintColor="#0ECD87" />;
        case 'queue':
          return <SymbolView name="list.bullet" size={24} tintColor="#FFBB38" />;
        default:
          return <SymbolView name="calendar.badge.clock" size={24} tintColor="#FFBB38" />;
      }
    } else {
      return <CalendarCheck size={24} color="#FFBB38" weight="fill" />;
    }
  };

  if (!visible) return null;

  return (
    <View style={styles.overlay} pointerEvents="none">
      <Animated.View
        style={[
          styles.container,
          { top: insets.top + Spacing.sm },
          animatedStyle,
        ]}
      >
        <BlurView intensity={60} tint="light" style={styles.blurContainer}>
          <View style={styles.content}>
            <View style={styles.iconContainer}>{renderIcon()}</View>
            <View style={styles.textContainer}>
              <Text style={styles.title}>{title}</Text>
              {subtitle && <Text style={styles.subtitle}>{subtitle}</Text>}
            </View>
          </View>
        </BlurView>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 9999,
  },
  container: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  blurContainer: {
    borderRadius: BorderRadius.round,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(0, 0, 0, 0.1)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 4,
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: Spacing.sm + 2,
    paddingHorizontal: Spacing.md,
    gap: Spacing.sm,
    backgroundColor: 'rgba(255, 255, 255, 0.75)',
  },
  iconContainer: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textContainer: {
    marginRight: Spacing.xs,
    justifyContent: 'center',
    alignItems: 'center',
  },
  title: {
    ...Typography.callout,
    fontWeight: '600',
    color: Colors.text,
  },
  subtitle: {
    ...Typography.footnote,
    color: Colors.textSecondary,
    marginTop: 1,
  },
  actionButton: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: Spacing.sm,
    marginLeft: Spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionLabel: {
    ...Typography.callout,
    fontWeight: '700',
    color: '#007A55',
  },
  emojiIcon: {
    fontSize: 24,
  },
});

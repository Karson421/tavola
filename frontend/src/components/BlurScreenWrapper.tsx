import React, { ReactNode } from 'react';
import { View, Text, StyleSheet, Platform, TouchableOpacity } from 'react-native';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import MaskedView from '@react-native-masked-view/masked-view';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { easeGradient } from 'react-native-easing-gradient';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { ChevronLeft } from 'lucide-react-native';
import { Colors, Spacing } from '../constants';

const HEADER_HEIGHT = Platform.OS === 'web' ? 52 : 44;
// On web the header is opaque. Reserve the fading edge only for native blur.
const BLUR_EXTRA = Platform.OS === 'web' ? 0 : 30;

interface BlurScreenWrapperProps {
  title?: string;
  children: ReactNode;
  showBackButton?: boolean;
  headerLeft?: ReactNode;
  headerCenter?: ReactNode;
  headerRight?: ReactNode;
  headerTransparent?: boolean;
  headerBackground?: string;
  backButtonColor?: string;
  backButtonLabel?: string;
  hideHeader?: boolean;
}

export function BlurScreenWrapper({ title, children, showBackButton = false, headerLeft, headerCenter, headerRight, headerTransparent = false, headerBackground, backButtonColor, backButtonLabel, hideHeader = false }: BlurScreenWrapperProps) {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const { t } = useTranslation();
  const resolvedBackButtonLabel = backButtonLabel ?? t('back');
  const headerTotalHeight = HEADER_HEIGHT + insets.top;
  const blurHeight = headerTotalHeight + BLUR_EXTRA;
  const resolvedBackButtonColor = backButtonColor || Colors.primary;

  // 遮罩渐变：黑色=显示，透明=隐藏（从上到下，底部淡出）
  const { colors, locations } = easeGradient({
    colorStops: {
      0: { color: 'rgba(0,0,0,0.99)' },
      0.5: { color: 'black' },
      1: { color: 'transparent' },
    },
  });

  const useSolidHeader = !!headerBackground;
  const useBlurHeader = !headerTransparent && !useSolidHeader;

  return (
    <View style={[styles.container, headerTransparent && styles.containerTransparent]}>
      {/* 内容区域 - 在 blur 下方 */}
      <View style={styles.content}>
        {children}
      </View>

      {!hideHeader && (
        <View style={[styles.headerContainer, { height: useBlurHeader ? blurHeight : headerTotalHeight }]} pointerEvents="box-none">
          {/* Solid color background */}
          {useSolidHeader && (
            <View style={[StyleSheet.absoluteFill, { backgroundColor: headerBackground }]} />
          )}

          {/* Blur background */}
          {useBlurHeader && (
             Platform.OS === 'web' ? <View pointerEvents="none" style={[StyleSheet.absoluteFill,{backgroundColor:'#faf9f4', borderBottomWidth:1, borderBottomColor:'#e6e6dc'}]} /> : <MaskedView
              maskElement={
                <LinearGradient
                  locations={locations as [number, number, ...number[]]}
                  colors={colors as [string, string, ...string[]]}
                  style={StyleSheet.absoluteFill}
                />
              }
              style={StyleSheet.absoluteFill}
              pointerEvents="none"
            >
              {/* 背景渐变层 */}
              <LinearGradient
                colors={
                  Platform.OS === 'ios'
                    ? ['rgba(242,242,247,1)', 'rgba(242,242,247,0.2)']
                    : ['rgba(242,242,247,0.98)', 'rgba(242,242,247,0.85)']
                }
                style={StyleSheet.absoluteFill}
              />
              {/* 模糊层 */}
              <BlurView
                intensity={Platform.OS === 'ios' ? 40 : 80}
                tint={Platform.OS === 'ios' ? 'systemChromeMaterialLight' : 'light'}
                style={StyleSheet.absoluteFill}
              />
            </MaskedView>
          )}

          {/* Header content */}
          <View style={[styles.headerContent, { marginTop: insets.top, height: HEADER_HEIGHT }]}>
            {headerLeft ? (
              <View style={[styles.headerSide, !headerCenter && !title && styles.headerSideExpanded]}>{headerLeft}</View>
            ) : showBackButton ? (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={resolvedBackButtonLabel} style={styles.headerSide} onPress={() => navigation.goBack()}>
                <ChevronLeft size={28} color={resolvedBackButtonColor} />
              </TouchableOpacity>
            ) : (
              <View style={styles.headerSide} />
            )}
            {headerCenter ? (
              <View style={styles.headerCenterContainer}>{headerCenter}</View>
            ) : title ? (
              <Text style={[styles.title, (headerTransparent || useSolidHeader) && styles.titleTransparent]} numberOfLines={1}>{title}</Text>
            ) : !headerLeft ? (
              <View style={styles.headerCenterContainer} />
            ) : null}
            <View style={styles.headerSide}>{headerRight}</View>
          </View>
        </View>
      )}
    </View>
  );
}

// 导出 header 高度供外部使用（用于 ScrollView 的 contentContainerStyle）
export function useBlurHeaderHeight() {
  const insets = useSafeAreaInsets();
  return HEADER_HEIGHT + insets.top;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Platform.OS === 'web' ? '#faf9f4' : Colors.background,
  },
  containerTransparent: {
    backgroundColor: 'transparent',
  },
  content: {
    flex: 1,
  },
  headerContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
  },
  headerContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
  },
  headerSide: {
    minWidth: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerSideExpanded: {
    flex: 1,
    alignItems: 'flex-start',
  },
  headerCenterContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    flex: 1,
    fontSize: 17,
    fontWeight: '600',
    color: Colors.text,
    textAlign: 'center',
  },
  titleTransparent: {
    color: Colors.surface,
  },
});

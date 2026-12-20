import {Action, desk, useDesktop, useCopy} from '../components/KitchenDesktop';
import React from 'react';
import { Text, View, TouchableOpacity, StyleSheet, Platform } from 'react-native';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import MaskedView from '@react-native-masked-view/masked-view';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { easeGradient } from 'react-native-easing-gradient';
import { useNavigation } from '@react-navigation/native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import {
  CalendarBlank,
  Notepad,
  Sparkle,
  ShoppingCart,
  UserCircle,
} from 'phosphor-react-native';
import { Colors } from '../constants';
import type { RootStackParamList } from '../types';

// SF Symbols for iOS
const sfSymbols: Record<string, { regular: SymbolViewProps['name']; fill: SymbolViewProps['name'] }> = {
  Discover: { regular: 'safari', fill: 'safari.fill' },
  Planner: { regular: 'clock', fill: 'clock.fill' },
  AI: { regular: 'sparkles', fill: 'sparkles' },
  Groceries: { regular: 'cart', fill: 'cart.fill' },
  Profile: { regular: 'person.circle', fill: 'person.circle.fill' },
};

// Phosphor icons for Android fallback
const phosphorIcons: Record<string, typeof CalendarBlank> = {
  Discover: Notepad,
  Planner: CalendarBlank,
  AI: Sparkle,
  Groceries: ShoppingCart,
  Profile: UserCircle,
};

const TAB_BAR_HEIGHT = Platform.OS === 'web' ? 62 : 25;
const GRADIENT_EXTRA = Platform.OS === 'web' ? 0 : 25;

export function useBlurTabBarHeight() {
  const insets = useSafeAreaInsets();
  return TAB_BAR_HEIGHT + insets.bottom + GRADIENT_EXTRA;
}

export function BlurTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const rootNavigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const copy = useCopy();
  const desktop = useDesktop();
  const totalHeight = TAB_BAR_HEIGHT + insets.bottom;
  const blurHeight = totalHeight + GRADIENT_EXTRA;

  // 遮罩渐变：黑色=显示，透明=隐藏（从上到下）
  const { colors, locations } = easeGradient({
    colorStops: {
      0: { color: 'transparent' },
      0.5: { color: 'black' },
      1: { color: 'rgba(0,0,0,0.99)' },
    },
  });

  const names:Record<string,string> = {
    Discover:copy('Discover','发现'), Planner:copy('Plan','计划'), AI:copy('AI kitchen','AI 厨房'),
    Groceries:copy('Groceries','购物'), Profile:copy('Account','账户'),
  };
  if (desktop) {
    const labels = [copy('Discover','发现'),copy('Week plan','周计划'),copy('✦  AI kitchen','✦  AI 厨房'),copy('Groceries','购物清单'),copy('Account','账户')];
    return <View style={[desk.row,{backgroundColor:'#faf9f4',paddingHorizontal:44,paddingVertical:14,borderBottomWidth:1,borderColor:'#e2e5dc'}]}>
      <Text style={{flex:1,fontSize:29,fontFamily: 'Pacifico_400Regular',color:'#204938'}}>Tavöla</Text>
      {state.routes.map((route,index)=><Action key={route.key} label={labels[index]} selected={state.index===index}
        onPress={()=>route.name==='AI'?rootNavigation.navigate('AIModal'):navigation.navigate(route.name)}/>)}
    </View>
  }
  return (
    <View style={[styles.container, { height: totalHeight }]}>
      {/* Progressive blur background */}
      <View style={[styles.blurWrapper, { height: blurHeight }]}>
         {Platform.OS === 'web' ? <View style={[StyleSheet.absoluteFill,{backgroundColor:'#faf9f4'}]} /> : <MaskedView
          maskElement={
            <LinearGradient
              locations={locations as [number, number, ...number[]]}
              colors={colors as [string, string, ...string[]]}
              style={StyleSheet.absoluteFill}
            />
          }
          style={StyleSheet.absoluteFill}
        >
          {/* 背景渐变层 */}
          <LinearGradient
            colors={
              Platform.OS === 'ios'
                ? ['rgba(242,242,247,0.2)', 'rgba(242,242,247,1)']
                : ['rgba(242,242,247,0.85)', 'rgba(242,242,247,0.98)']
            }
            style={StyleSheet.absoluteFill}
          />
          {/* 模糊层 */}
          <BlurView
            intensity={Platform.OS === 'ios' ? 40 : 80}
            tint={Platform.OS === 'ios' ? 'systemChromeMaterialLight' : 'light'}
            style={StyleSheet.absoluteFill}
          />
        </MaskedView>}
      </View>

      {/* Tab buttons */}
      <View style={[styles.tabBar, { height: TAB_BAR_HEIGHT, marginBottom: insets.bottom }]}>
        {state.routes.map((route, index) => {
          const { options } = descriptors[route.key];
          const isFocused = state.index === index;

          const onPress = () => {
            // AI tab opens as a modal instead of navigating to tab
            if (route.name === 'AI') {
              rootNavigation.navigate('AIModal');
              return;
            }

            const event = navigation.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });

            if (!isFocused && !event.defaultPrevented) {
              navigation.navigate(route.name);
            }
          };

          const onLongPress = () => {
            navigation.emit({
              type: 'tabLongPress',
              target: route.key,
            });
          };

          const color = Platform.OS === 'web' ? (isFocused ? '#174833' : '#536657')
            : isFocused ? Colors.text : Colors.textSecondary;

          return (
            <TouchableOpacity
              key={route.key}
              accessibilityRole="button"
              accessibilityState={isFocused ? { selected: true } : {}}
              aria-current={Platform.OS === 'web' && isFocused ? 'page' : undefined}
              accessibilityLabel={options.tabBarAccessibilityLabel ?? names[route.name]}
              onPress={onPress}
              onLongPress={onLongPress}
              style={[styles.tab,Platform.OS==='web' && {gap:4,borderTopWidth:2,borderTopColor:isFocused?'#21503d':'transparent'}]}
            >
              {Platform.OS === 'ios' ? (
                <SymbolView
                  name={isFocused ? sfSymbols[route.name].fill : sfSymbols[route.name].regular}
                  size={24}
                  tintColor={color}
                  style={!isFocused && styles.iconInactive}
                />
              ) : (
                (() => {
                  const Icon = phosphorIcons[route.name];
                  return (
                    <View style={!isFocused && styles.iconInactive}>
                      <Icon size={24} color={color} weight={isFocused ? 'fill' : 'regular'} />
                    </View>
                  );
                })()
              )}
              {Platform.OS === 'web' && <Text style={{fontSize:11,fontWeight:isFocused?'700':'500',color}}>{names[route.name]}</Text>}
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
  },
  blurWrapper: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
  },
  tabBar: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%',
  },
  iconInactive: {
    opacity: 1,
  },
});

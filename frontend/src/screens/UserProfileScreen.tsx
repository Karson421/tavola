import {normalizeIngredientKey} from '../utils/groceryKey';
import {API_CONFIG} from '../config/api';
import {useQueue} from '../context/QueueContext';
import {useGrocery} from '../context/GroceryContext';
import {desk, useDesktop, useCopy} from '../components/KitchenDesktop';
import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  Platform,
  Image,
  Animated,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { SymbolView } from 'expo-symbols';
import {
  UserCircle,
  Leaf,
  SignOut,
  CaretRight,
  Globe,
  Heart,
  ClockCounterClockwise,
  ChartBar,
  ShieldCheck,
  type IconProps,
} from 'phosphor-react-native';
import { getAuthTokenAsync, getUserId, clearSession, consumeNeedsProfileRefresh, enterDemoSession } from '../services/session';
import { useTranslation } from 'react-i18next';
import { DEV_MODE } from '../config/devMode';
import { BlurScreenWrapper, useBlurHeaderHeight } from '../components/BlurScreenWrapper';
import { useBlurTabBarHeight } from '../navigation/BlurTabBar';
import { LanguageSelector } from '../components/LanguageSelector';
import { useLanguage } from '../context/LanguageContext';
import { ConfirmationBottomSheet } from '../components/ConfirmationBottomSheet';
import { Colors, Spacing, Typography } from '../constants';
import type { RootStackParamList } from '../types';
import { fetchProfileFromBackend, type ProfileData } from '../services/profileService';



type NavigationProp = NativeStackNavigationProp<RootStackParamList>;
type PhosphorIcon = React.ComponentType<IconProps>;

// Keys holding per-user local data that must not survive sign-out.
const USER_SCOPED_STORAGE_PATTERN =
  /^(grocery[.]|mealPlan[.]|localFavorites$|localAIRecipes$|recently(Viewed|Cooked)RecipesLocal$|dietary_preferences$|cookingProgress|stepPlayback[.]progress[.]|recipeIdMapping$|recentRecipeSyncQueueV1$|grocerySyncQueueV1$|discoverRecipes|editorPick)/;

// Skeleton component
function Skeleton({ width, height, borderRadius = 4, style }: {
  width: number | string;
  height: number;
  borderRadius?: number;
  style?: object;
}) {
  const animatedValue = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(animatedValue, { toValue: 1, duration: 1000, useNativeDriver: true }),
        Animated.timing(animatedValue, { toValue: 0, duration: 1000, useNativeDriver: true }),
      ])
    );
    animation.start();
    return () => animation.stop();
  }, [animatedValue]);

  const opacity = animatedValue.interpolate({
    inputRange: [0, 1],
    outputRange: [0.3, 0.7],
  });

  return (
    <Animated.View
      style={[{ width, height, borderRadius, backgroundColor: '#E5E5EA', opacity }, style]}
    />
  );
}

// Profile Header Skeleton
function ProfileSkeleton() {
  return (
    <>
      <View style={styles.profileHeader}>
        <Skeleton width={80} height={80} borderRadius={40} />
        <View style={styles.profileInfo}>
          <Skeleton width={120} height={24} borderRadius={6} />
          <Skeleton width={180} height={16} borderRadius={4} style={{ marginTop: 6 }} />
        </View>
        <Skeleton width={16} height={16} borderRadius={4} />
      </View>
      <View style={styles.section}>
        <Skeleton width={80} height={18} borderRadius={4} style={{ marginLeft: Spacing.md, marginBottom: Spacing.sm }} />
        {[1, 2, 3].map((i) => (
          <View key={i} style={styles.itemContent}>
            <Skeleton width={28} height={28} borderRadius={6} />
            <Skeleton width={150} height={18} borderRadius={4} style={{ marginLeft: Spacing.sm }} />
          </View>
        ))}
      </View>
    </>
  );
}

// Menu Item Component (Settings style)
interface MenuItemProps {
  icon: PhosphorIcon;
  sfSymbol: string;
  title: string;
  subtitle?: string;
  isLast?: boolean;
  isDestructive?: boolean;
  onPress?: () => void;
}

function MenuItem({ icon: Icon, sfSymbol, title, subtitle, isLast, isDestructive, onPress }: MenuItemProps) {
  return (
    <TouchableOpacity accessibilityRole="button" style={styles.menuItem} onPress={onPress} activeOpacity={0.7}>
      <View style={styles.itemContent}>
        <View style={styles.iconContainer}>
          {Platform.OS === 'ios' ? (
            <SymbolView name={sfSymbol as any} size={20} tintColor={isDestructive ? '#FF3B30' : Colors.textSecondary} />
          ) : (
            <Icon size={20} color={isDestructive ? '#FF3B30' : Colors.textSecondary} />
          )}
        </View>
        <View style={styles.menuTextContainer}>
          <Text style={[styles.menuTitle, isDestructive && styles.destructiveText]}>{title}</Text>
          {subtitle && <Text style={styles.menuSubtitle}>{subtitle}</Text>}
        </View>
        {Platform.OS === 'ios' ? (
          <SymbolView name="chevron.right" size={14} tintColor="#C7C7CC" />
        ) : (
          <CaretRight size={16} color="#C7C7CC" weight="bold" />
        )}
      </View>
      {!isLast && <View style={styles.divider} />}
    </TouchableOpacity>
  );
}

// Section Component
function Section({ title, children }: { title?: string; children: React.ReactNode }) {
  const desktop = useDesktop();
  return (
    <View style={[styles.section,Platform.OS === 'web' && !desktop && styles.compactSection,desktop && {marginTop:0,padding:16,borderRadius:18,backgroundColor:'white'}]}>
      {title && <Text style={styles.sectionTitle}>{title}</Text>}
      {children}
    </View>
  );
}

export function UserProfileScreen() {
  const { t } = useTranslation();
  const desktop = useDesktop();
  const copy = useCopy();
  const compactWeb = Platform.OS === 'web' && !desktop;
  const navigation = useNavigation<NavigationProp>();
  const [catalogue,setCatalogue]=useState<number|null>(null);
  useFocusEffect(React.useCallback(()=>{
    if (!desktop) return;
    const controller = new AbortController();
    fetch(API_CONFIG.BASE_URL+'/api/recipes',{signal:controller.signal})
      .then(r=>r.json()).then(data=>setCatalogue(Array.isArray(data.data)?data.data.length:null))
      .catch(()=>{if(!controller.signal.aborted)setCatalogue(null)});
    return ()=>controller.abort();
  },[desktop]));
  const {queue, clearQueue}=useQueue();
  const {items, refreshItems}=useGrocery();
  const headerHeight = useBlurHeaderHeight();
  const tabBarHeight = useBlurTabBarHeight();
  const insets = useSafeAreaInsets();
  const { currentLanguage, supportedLanguages } = useLanguage();
  const [showLanguageSelector, setShowLanguageSelector] = useState(false);

  const currentLanguageName = supportedLanguages.find(l => l.code === currentLanguage)?.nativeName || currentLanguage;

  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<ProfileData>(() => ({
    name: '',
    email: '',
    status: '',
    heightCm: 0,
    weightKg: 0,
    isLoggedIn: false,
    isNewUser: false,
    isAdmin: false,
    preferences: [],
    stats: [],
  }));
  const [isSignOutSheetVisible, setIsSignOutSheetVisible] = useState(false);
  const isLoadingRef = useRef(false);

  const loadProfile = useCallback(async () => {
    if (isLoadingRef.current) return;
    isLoadingRef.current = true;
    setLoading(true);

    const token = await getAuthTokenAsync();
    if (!token) {
      if (DEV_MODE) {
        setProfile({
          name: 'demo',
          email: 'demo@example.com',
          heightCm: 175,
          weightKg: 70,
          status: 'profile.synced',
          isLoggedIn: true,
          isNewUser: false,
          isAdmin: false,
          localAvatar: undefined,
          preferences: [],
          stats: [],
        });
        setLoading(false);
        isLoadingRef.current = false;
        return;
      }
      setProfile({
        name: 'profile.guest',
        email: 'profile.signInPrompt',
        heightCm: 0,
        weightKg: 0,
        status: 'profile.notSignedIn',
        isLoggedIn: false,
        isNewUser: false,
        preferences: [],
        stats: [],
      });
      setLoading(false);
      isLoadingRef.current = false;
      return;
    }

    try {
      const backendProfile = await fetchProfileFromBackend(getUserId(), token);
      setProfile({
        ...backendProfile,
        isLoggedIn: true,
        picture: backendProfile.picture ?? undefined,
      });
      if (backendProfile.isNewUser) {
        navigation.navigate('UserRegistration', {
          profile: { name: backendProfile.name ?? undefined, email: backendProfile.email ?? undefined },
        });
      }
    } catch (error) {
      console.error('[UserProfile] fetchProfileFromBackend failed', error);
      setProfile({
        name: 'profile.guest',
        email: 'profile.signInPrompt',
        heightCm: 0,
        weightKg: 0,
        status: 'profile.fetchError',
        isLoggedIn: false,
        isNewUser: false,
        preferences: [],
        stats: [],
      });
    } finally {
      setLoading(false);
      isLoadingRef.current = false;
    }
  }, [navigation]);

  useEffect(() => { loadProfile(); }, [loadProfile]);

  useFocusEffect(
    useCallback(() => {
      if (consumeNeedsProfileRefresh()) loadProfile();
    }, [loadProfile])
  );

  const handleSignOutPress = useCallback(() => setIsSignOutSheetVisible(true), []);

  const handleConfirmSignOut = useCallback(async () => {
    setIsSignOutSheetVisible(false);
    try {
      // Remove every user-scoped local key so the next session starts clean.
      const keys = await AsyncStorage.getAllKeys();
      const userKeys = keys.filter((key) => USER_SCOPED_STORAGE_PATTERN.test(key));
      if (userKeys.length > 0) {
        await AsyncStorage.multiRemove(userKeys);
      }
      // Providers are mounted above the navigator, so reset their in-memory state too.
      clearQueue();
      clearSession();
      try {
        await refreshItems();
      } catch {
        // Guest grocery refresh is best-effort; storage is already cleared.
      }
      navigation.reset({ index: 0, routes: [{ name: 'GoogleLogin' }] });
    } catch (err) {
      console.error('登出失败:', err);
    }
  }, [navigation, clearQueue, refreshItems]);

  const handleCancelSignOut = useCallback(() => setIsSignOutSheetVisible(false), []);

  return (
    <>
      <BlurScreenWrapper hideHeader={desktop} title={t('navigation.tabs.profile')}>
        <ScrollView
          style={Platform.OS === 'web' ? {backgroundColor:'#faf9f4'} : undefined}
          contentContainerStyle={[
            styles.scrollContent,
            compactWeb && {paddingHorizontal:16},
            desktop && {maxWidth:1040,width:'100%',alignSelf:'center'},
            { paddingTop: desktop ? 42 : headerHeight + (compactWeb ? 16 : 0), paddingBottom: tabBarHeight + insets.bottom + (compactWeb ? 22 : 0) },
          ]}
        >
          {loading ? (
            <ProfileSkeleton />
          ) : (
            <>
              <View style={desktop ? {flexDirection:'row',gap:44,alignItems:'flex-start',paddingHorizontal:28} : undefined}>
              <View style={desktop ? {width:'35%',gap:12} : undefined}>
              {/* Profile Header */}
              <View style={[styles.profileHeader,compactWeb && styles.compactProfile,desktop && {flexDirection:'column',alignItems:'flex-start',padding:28,backgroundColor:'#183e30',borderRadius:20,gap:18}]}>
                <View style={styles.avatarContainer}>
                   {!profile.isLoggedIn || profile.email==='demo@example.com' ? (
                    <View style={{width:80,height:80,borderRadius:40,backgroundColor:'#ffcf78',alignItems:'center',justifyContent:'center'}}>
                      <Text style={{fontSize:49,lineHeight:62,color:'#204938',fontFamily:'Pacifico_400Regular'}}>d</Text>
                    </View>
                  ) : profile.localAvatar ? (
                    <Image source={profile.localAvatar} style={styles.avatar} />
                  ) : profile.picture ? (
                    <Image source={{ uri: profile.picture }} style={styles.avatar} />
                  ) : Platform.OS === 'ios' ? (
                    <SymbolView name="person.crop.circle.fill" size={64} tintColor={profile.isLoggedIn ? "#3C3C43" : "#AEAEB2"} />
                  ) : (
                    <UserCircle size={64} color={profile.isLoggedIn ? "#3C3C43" : "#AEAEB2"} weight="fill" />
                  )}
                </View>
                <View style={desktop ? {gap:3} : styles.profileInfo}>
                  <Text style={[styles.profileName,compactWeb && {fontFamily:'Georgia, serif',fontSize:28,lineHeight:34,color:'#fffaf0'},desktop && {color:'#fffaf0',fontFamily:'Georgia, serif',fontSize:36,lineHeight:43}]}>
                    {profile.isLoggedIn ? profile.name : 'Demo'}
                  </Text>
                  <Text style={[styles.profileEmail,compactWeb && {fontSize:14},Platform.OS==='web' && {color:'#cee0cf'}]}>
                    {profile.isLoggedIn ? profile.email : copy('Your sample kitchen','你的示例厨房')}
                  </Text>
                </View>
              </View>

              {Platform.OS === 'web' && <>
                <View style={{marginTop:compactWeb?12:0,backgroundColor:'#edf0e6',borderRadius:18,paddingHorizontal:22}}>
                  {[{label:copy('Planned meals','已计划餐食'),value:queue.length,screen:'Planner'},
                    {label:copy('Grocery items','购物清单'),value:new Set(items.map(item=>normalizeIngredientKey(item.name))).size,screen:'Groceries'}].map(entry=>
                    <TouchableOpacity accessibilityRole="button" key={entry.screen} style={[desk.row,{paddingVertical:compactWeb?12:18}]} onPress={()=>navigation.navigate('MainTabs',{screen:entry.screen} as never)}>
                      <Text style={[desk.text,{flex:1}]}>{entry.label}</Text><Text style={desk.text}>{entry.value}   →</Text>
                    </TouchableOpacity>)}
                </View>
                {desktop && catalogue!==null && <Text style={{color:'#566956',padding:6}}>{catalogue}{copy(' recipes in your library',' 道馆藏食谱')}</Text>}
              </>}
              </View>
              <View style={desktop ? {flex:1,gap:22} : undefined}>
              {!profile.isLoggedIn && (
                <Section title={copy('Your kitchen','你的厨房')}>
                  <MenuItem icon={Heart} sfSymbol="heart" title={copy('Saved recipes','已收藏的食谱')}
                    onPress={()=>navigation.navigate('Favorites')} />
                </Section>
              )}
              {profile.isLoggedIn && (
                <Section title={t('profile.sections.activity')}>
                  <MenuItem
                    icon={Heart}
                    sfSymbol="heart"
                    title={t('profile.quickCards.favorites')}
                    onPress={() => navigation.navigate('Favorites')}
                  />
                  <MenuItem
                    icon={ClockCounterClockwise}
                    sfSymbol="clock.arrow.circlepath"
                    title={t('profile.quickCards.history')}
                    onPress={() => navigation.navigate('BrowsingHistory')}
                  />
                  <MenuItem
                    icon={ChartBar}
                    sfSymbol="chart.bar"
                    title={t('profile.quickCards.statistic')}
                    onPress={() => navigation.navigate('MonthlyStats')}
                    isLast
                  />
                </Section>
              )}

              {/* Settings Section */}
              <Section title={t('profile.sections.settings')}>
                {profile.isLoggedIn && (
                  <MenuItem
                    icon={Leaf}
                    sfSymbol="leaf"
                    title={t('profile.dietary.title')}
                    onPress={() => navigation.navigate('DietaryPreferences')}
                  />
                )}
                <MenuItem
                  icon={Globe}
                  sfSymbol="globe"
                  title={`${t('settings.language')}: ${currentLanguageName}`}
                  onPress={() => setShowLanguageSelector(true)}
                  isLast
                />
              </Section>

              {/* Admin Section - Only for admin users */}
              {profile.isLoggedIn && profile.isAdmin && (
                <Section title={t('profile.admin.title')}>
                  <MenuItem
                    icon={ShieldCheck}
                    sfSymbol="shield.checkered"
                    title={t('profile.admin.recipeRecommendation')}
                    onPress={() => navigation.navigate('AdminRecipeRecommendations')}
                    isLast
                  />
                </Section>
              )}

              {DEV_MODE && Platform.OS === 'web' && profile.email === 'demo@example.com' && (
                <Section title="Demo">
                  <MenuItem icon={SignOut} sfSymbol="arrow.counterclockwise" title="Reset demo"
                    onPress={async () => {
                      if (!window.confirm(copy(
                        'Clear your demo favorites, history, grocery list and meal plan? AI limits stay the same.',
                        '清空演示中的收藏、浏览历史、购物清单和周计划？AI 额度保持不变。'
                      ))) return;
                      const keys = await AsyncStorage.getAllKeys();
                      const demoKeys = keys.filter(key => USER_SCOPED_STORAGE_PATTERN.test(key));
                      if (demoKeys.length > 0) {
                        await AsyncStorage.multiRemove(demoKeys);
                      }
                      clearSession();
                      await enterDemoSession();
                      window.location.reload();
                    }} isLast />
                </Section>
              )}
              {/* Account Section - Sign Out */}
              {profile.isLoggedIn && (
                <Section title={t('profile.sections.account')}>
                  <MenuItem
                    icon={SignOut}
                    sfSymbol="rectangle.portrait.and.arrow.right"
                    title={t('profile.actions.signOutAllDevices')}
                    onPress={handleSignOutPress}
                    isDestructive
                    isLast
                  />
                </Section>
              )}
              </View></View>
            </>
          )}
        </ScrollView>
      </BlurScreenWrapper>

      <LanguageSelector
        visible={showLanguageSelector}
        onClose={() => setShowLanguageSelector(false)}
      />

      <ConfirmationBottomSheet
        isVisible={isSignOutSheetVisible}
        title={t('profile.signOutConfirm.title')}
        subtitle={t('profile.signOutConfirm.message')}
        confirmButtonText={t('profile.signOutConfirm.confirm')}
        cancelButtonText={t('profile.signOutConfirm.cancel')}
        onClose={handleCancelSignOut}
        onConfirm={handleConfirmSignOut}
      />
    </>
  );
}

const styles = StyleSheet.create({
  scrollContent: {},
  compactProfile: {
    backgroundColor: '#183e30',
    borderRadius: 20,
    paddingVertical: 18,
  },
  compactSection: {
    backgroundColor: 'white',
    borderRadius: 18,
    marginTop: 14,
    paddingTop: 18,
    paddingBottom: 4,
  },
  // Profile Header
  profileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.lg,
    backgroundColor: Colors.background,
  },
  avatarContainer: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#ECECEF',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatar: {
    width: 80,
    height: 80,
    borderRadius: 40,
  },
  profileInfo: {
    flex: 1,
    marginLeft: Spacing.md,
  },
  profileName: {
    ...Typography.title1,
    color: Colors.text,
  },
  profileEmail: {
    ...Typography.body,
    color: Colors.textSecondary,
    marginTop: 4,
  },
  // Section
  section: {
    marginTop: Spacing.lg,
  },
  sectionTitle: {
    ...Typography.footnote,
    color: '#53705d',
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    paddingHorizontal: Spacing.md,
    marginBottom: Spacing.sm,
  },
  // Menu Item
  menuItem: {
    backgroundColor: 'transparent',
  },
  itemContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.md,
  },
  iconContainer: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: Spacing.sm,
  },
  menuTextContainer: {
    flex: 1,
  },
  menuTitle: {
    ...Typography.callout,
    fontWeight: '400',
    color: Colors.text,
  },
  menuSubtitle: {
    ...Typography.footnote,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  destructiveText: {
    color: '#FF3B30',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: Colors.border,
    marginHorizontal: Spacing.md,
  },
});

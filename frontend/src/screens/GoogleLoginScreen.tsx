import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
  Platform,
} from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { LinearGradient } from 'expo-linear-gradient';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Colors, Spacing, BorderRadius, Typography } from '../constants';
import type { RootStackParamList } from '../types';
import { loginWithGoogle } from '../services/authService';
import { clearSession, enterDemoSession, setNeedsDiscoverRefreshOnDailyFirstLogin, setSession } from '../services/session';
import { makeRedirectUri, ResponseType } from 'expo-auth-session';
import * as Google from 'expo-auth-session/providers/google';
import Constants from 'expo-constants';
import { useCopy } from '../components/KitchenDesktop';


// Keep the original movie on native devices. Web gets a smaller, silent loop.
const videoSource = Platform.OS === 'web' ? null : require('../../assets/videos/onboarding.mp4');
const googleLogo = require('../../assets/images/google-logo.png');
const GOOGLE_WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
const GOOGLE_IOS_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
const GOOGLE_ANDROID_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID;
const EXPO_PROXY_PROJECT = '@larder/larder';
const EXPO_PROXY_REDIRECT = `https://auth.expo.io/${EXPO_PROXY_PROJECT}`;

interface UserProfile {
  name?: string;
  email?: string;
  picture?: string;
}

export function GoogleLoginScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const copy = useCopy();
  const { width, height } = useWindowDimensions();
  const wide = Platform.OS === 'web' && width >= 900;
  const short = height < 520;
  const [paused, setPaused] = useState(() =>
    Platform.OS === 'web' && (window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData)
  );
  const videoRef = React.useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (!video || paused || video.hasAttribute('src')) return;
    // Paint the poster and controls before competing for bandwidth with the loop.
    const timer = window.setTimeout(() => {
      video.src = '/kitchen-loop.mp4';
      void video.play().catch(() => setPaused(true));
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [paused]);
  const googleEnabled = Platform.select({
    ios: GOOGLE_IOS_CLIENT_ID,
    android: GOOGLE_ANDROID_CLIENT_ID,
    default: GOOGLE_WEB_CLIENT_ID,
  });
  const isExpoGo = Constants.appOwnership === 'expo';
  const useProxy = __DEV__ && isExpoGo;

  const player = useVideoPlayer(Platform.OS === 'web' ? null : videoSource, (player) => {
    player.loop = true;
    player.muted = Platform.OS === 'web';
    player.volume = 0.3;
  });

  // Pause video when screen loses focus, resume when focused
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS === 'web') return;
      try {
        const playback = player.play() as unknown as Promise<void> | undefined;
        playback?.catch(() => {});
      } catch {}
      return () => {
        try {
          player.pause();
        } catch {}
      };
    }, [player])
  );

  const redirectUri = useMemo(
    () =>
      makeRedirectUri(
        useProxy
          ? ({
              useProxy: true,
              projectNameForProxy: EXPO_PROXY_PROJECT,
            } as any)
          : ({
              scheme: 'larder',
            } as any)
      ),
    [useProxy]
  );

  const [request, response, promptAsync] = Google.useAuthRequest({
    clientId: GOOGLE_WEB_CLIENT_ID ?? '',
    iosClientId: GOOGLE_IOS_CLIENT_ID,
    androidClientId: GOOGLE_ANDROID_CLIENT_ID,
    scopes: ['profile', 'email'],
    selectAccount: true,
    responseType: ResponseType.IdToken,
    usePKCE: false,
    redirectUri,
  });

  useEffect(() => {
    if (!response || response.type !== 'success') return;
    const idToken = response.params?.id_token ?? response.authentication?.idToken;
    if (!idToken) {
      const errorMessage =
        typeof response.params?.error === 'string'
          ? response.params.error
          : copy('Could not get a Google sign-in token. Please try again.', '无法获取 Google 登录凭证，请稍后再试。');
      Alert.alert(copy('Sign-in failed', '登录失败'), errorMessage);
      return;
    }

    setLoading(true);
    (async () => {
      try {
        const result = await loginWithGoogle(idToken);
        setSession(result.userId, result.token, result.googleIdentifier ?? undefined);
        await setNeedsDiscoverRefreshOnDailyFirstLogin(result.userId);

        // Set profile for display
        setProfile({
          name: result.name ?? undefined,
          email: result.email ?? undefined,
        });

        if (result.isNewUser) {
          navigation.reset({
            index: 0,
            routes: [
              {
                name: 'UserRegistration',
                params: {
                  profile: {
                    name: result.name ?? undefined,
                    email: result.email ?? undefined,
                  },
                },
              },
            ],
          });
        } else {
          navigation.reset({
            index: 0,
            routes: [{ name: 'MainTabs' }],
          });
        }
      } catch (error) {
        Alert.alert(
          copy('Sign-in failed', '登录失败'),
          error instanceof Error ? error.message : copy('Please try again.', '请再试一次。')
        );
      } finally {
        setLoading(false);
      }
    })();
  }, [response, navigation]);

  const handleLogin = () => {
    if (!request) return;
    if (!GOOGLE_WEB_CLIENT_ID) {
      Alert.alert(
        copy('Missing configuration', '缺少配置'),
        copy(
          'Set EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID in your Expo environment variables.',
          '请在 Expo 环境变量中设置 EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID。'
        )
      );
      return;
    }
    if (useProxy) {
      (async () => {
        try {
          const authUrl = await request.makeAuthUrlAsync(Google.discovery);
          const authUrlWithProxyRedirect = authUrl.replace(
            /redirect_uri=[^&]*/i,
            `redirect_uri=${encodeURIComponent(EXPO_PROXY_REDIRECT)}`
          );
          const startUrl = `${EXPO_PROXY_REDIRECT}/start?authUrl=${encodeURIComponent(
            authUrlWithProxyRedirect
          )}&returnUrl=${encodeURIComponent(redirectUri)}`;
          await promptAsync({ url: startUrl });
        } catch (error) {
          Alert.alert(
            copy('Sign-in failed', '登录失败'),
            error instanceof Error ? error.message : copy('Please try again.', '请再试一次。')
          );
        }
      })();
      return;
    }
    promptAsync();
  };

  const handleLogout = useCallback(() => {
    clearSession();
    setProfile(null);
  }, []);

  const handleEnterApp = useCallback(async () => {
    await enterDemoSession();
    navigation.reset({
      index: 0,
      routes: [{ name: 'MainTabs' }],
    });
  }, [navigation]);

  return (
    <View style={styles.container}>
      {/* Video Background */}
      {Platform.OS === 'web' ? <video ref={videoRef} muted loop playsInline preload="none" aria-hidden="true"
        poster="/kitchen-poster.webp"
        onPause={() => setPaused(true)} onPlaying={() => setPaused(false)}
        style={{position:'absolute',width:'100%',height:'100%',objectFit:'cover'}}/> : <VideoView
        player={player}
        style={styles.video}
        contentFit="cover"
        nativeControls={false}
      />}

      {/* Gradient Overlay */}
      <LinearGradient
        start={{x:0,y:0}} end={{x:wide ? 1 : 0,y:wide ? 0 : 1}}
        colors={wide ? ['rgba(6,29,20,0.93)', 'rgba(8,26,18,0.60)', 'rgba(0,0,0,0.08)']
          : ['rgba(0,0,0,0.45)', 'rgba(0,0,0,0.14)', 'rgba(5,22,14,0.94)']}
        locations={[0, 0.5, 1]}
        style={styles.overlay}
      />

      {/* Top Header */}
      <View style={[styles.topHeader, { top: insets.top + (wide ? 30 : 12) }, wide && {left:width*.075,right:width*.06}]}>
        {/* Tavöla Logo */}
        <Text style={styles.logoText}>Tavöla</Text>

        <View style={{flexDirection:'row',gap:12,alignItems:'center'}}>
        {Platform.OS === 'web' && <TouchableOpacity accessibilityRole="button"
          accessibilityLabel={paused ? copy('Play background video','播放背景视频') : copy('Pause background video','暂停背景视频')}
          style={styles.videoToggle}
          onPress={() => {
            const video = videoRef.current;
            if (!video) return;
            if (!paused) { video.pause(); setPaused(true); return; }
            if (!video.hasAttribute('src')) video.src = '/kitchen-loop.mp4';
            void video.play().catch(() => setPaused(true));
          }}>
          <Text style={{color:'white',fontSize:16}}>{paused ? '▶' : 'Ⅱ'}</Text>
        </TouchableOpacity>}
        <TouchableOpacity
          accessibilityRole="button"
          onPress={handleEnterApp}
          activeOpacity={0.7}
          style={styles.skipButton}
        >
          <Text style={styles.skipButtonText}>{copy('Try sample recipes', '试用示例食谱')}</Text>
        </TouchableOpacity>
        </View>
      </View>

      {/* Content */}
      <View style={[styles.content, { paddingBottom: insets.bottom + (short ? 12 : 32) },
        wide && {paddingLeft:width*.075,alignItems:'flex-start',justifyContent:short?'flex-end':'center',paddingTop:64}]}>
        {profile ? (
          <View style={styles.profileSection}>
            <BlurView intensity={40} tint="dark" style={styles.profileCard}>
              {profile.picture ? (
                <Image source={{ uri: profile.picture }} style={styles.avatar} />
              ) : null}
              <Text style={styles.profileName}>{profile.name ?? copy('Google user', 'Google 用户')}</Text>
              {profile.email ? <Text style={styles.profileEmail}>{profile.email}</Text> : null}
              <View style={styles.profileActions}>
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={handleEnterApp}
                  style={styles.primaryButton}
                  activeOpacity={0.8}
                >
                  <Text style={styles.primaryButtonLabel}>{copy('Continue', '继续')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={handleLogout}
                  style={styles.secondaryButton}
                  activeOpacity={0.8}
                >
                  <Text style={styles.secondaryButtonLabel}>{copy('Sign out', '退出登录')}</Text>
                </TouchableOpacity>
              </View>
            </BlurView>
          </View>
        ) : (
          <>
            {!short && (
              <View style={{gap:12,marginBottom:wide?32:22,maxWidth:wide?540:460}}>
                <Text accessibilityRole="header" style={{color:'white',fontFamily:Platform.OS==='web'?'Georgia, serif':undefined,
                  fontSize:wide?Math.min(width*.057,height*.095,84):38,letterSpacing:-1.4,lineHeight:wide?Math.min(width*.061,height*.1,90):41}}>
                  {copy('Dinner starts\nin your fridge.', '从冰箱开始，计划晚餐。')}
                </Text>
                <Text style={{color:'#f6f6ec',fontSize:wide?18:15,lineHeight:wide?27:22,maxWidth:420}}>
                  {copy('Take a photo of your ingredients, get recipe ideas and plan your week.', '拍下你有的食材，获取食谱灵感，安排一周的餐食。')}
                </Text>
              </View>
            )}
            {googleEnabled ? (
            <TouchableOpacity
              style={[styles.googleButton, (loading || !request) && styles.buttonDisabled]}
              onPress={handleLogin}
              disabled={loading || !request}
              activeOpacity={0.8}
            >
              {loading ? (
                <ActivityIndicator color={Colors.text} size={20} />
              ) : (
                <Image
                  source={googleLogo}
                  style={styles.googleIcon}
                />
              )}
              <Text style={styles.googleButtonLabel}>{copy('Continue with Google', '使用 Google 继续')}</Text>
            </TouchableOpacity>
            ) : (
              <TouchableOpacity accessibilityRole="button" style={styles.googleButton} onPress={handleEnterApp}>
                <Text style={styles.googleButtonLabel}>{copy('Explore the demo →', '进入演示 →')}</Text>
              </TouchableOpacity>
            )}
            <Text style={[styles.termsText,wide && {textAlign:'left'}]}>
              {copy('Try a sample meal plan and shopping list.', '体验示例周计划和购物清单。')}
            </Text>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'black',
  },
  video: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    height: '100%',
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
  },
  topHeader: {
    position: 'absolute',
    left: Spacing.md,
    right: Spacing.md,
    zIndex: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  logoText: {
    fontSize: 38,
    fontFamily: 'Pacifico_400Regular',
    color: 'white',
  },
  skipButton: {
    minHeight: 44,
    paddingHorizontal: 14,
    paddingVertical: 10,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 50,
    backgroundColor: 'rgba(255,255,255,0.15)',
  },
  skipButtonText: {
    ...Typography.subhead,
    color: 'white',
    fontWeight: '600',
  },
  content: {
    flex: 1,
    justifyContent: 'flex-end',
    paddingHorizontal: Spacing.lg,
  },
  googleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'white',
    borderRadius: BorderRadius.lg,
    borderCurve: 'continuous',
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.lg,
    gap: Spacing.sm,
  },
  googleIcon: {
    width: 20,
    height: 20,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  googleButtonLabel: {
    ...Typography.bodyBold,
    color: Colors.text,
  },
  termsText: {
    ...Typography.subhead,
    color: 'rgba(255,255,255,0.88)',
    textAlign: 'center',
    marginTop: Spacing.md,
  },
  videoToggle: {
    minWidth:44, height:44, borderRadius:22, backgroundColor:'rgba(8,24,18,.44)',
    alignItems:'center', justifyContent:'center', borderWidth:1, borderColor:'rgba(255,255,255,.52)',
  },
  profileSection: {
    marginBottom: Spacing.lg,
  },
  profileCard: {
    borderRadius: BorderRadius.lg,
    borderCurve: 'continuous',
    padding: Spacing.lg,
    alignItems: 'center',
    overflow: 'hidden',
  },
  avatar: {
    width: 80,
    height: 80,
    borderRadius: 40,
    marginBottom: Spacing.md,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.3)',
  },
  profileName: {
    ...Typography.title2,
    color: 'white',
    marginBottom: Spacing.xs,
  },
  profileEmail: {
    ...Typography.body,
    color: 'rgba(255,255,255,0.88)',
    marginBottom: Spacing.lg,
  },
  profileActions: {
    width: '100%',
    gap: Spacing.sm,
  },
  primaryButton: {
    backgroundColor: 'white',
    borderRadius: BorderRadius.md,
    borderCurve: 'continuous',
    paddingVertical: Spacing.md,
    alignItems: 'center',
  },
  primaryButtonLabel: {
    ...Typography.bodyBold,
    color: Colors.text,
  },
  secondaryButton: {
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderRadius: BorderRadius.md,
    borderCurve: 'continuous',
    paddingVertical: Spacing.md,
    alignItems: 'center',
  },
  secondaryButtonLabel: {
    ...Typography.bodyBold,
    color: 'white',
  },
});

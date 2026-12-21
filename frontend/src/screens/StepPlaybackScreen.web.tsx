import {HandControl} from '../services/gestureRecognition/HandControl.web';
import React, { useEffect, useState, useRef } from 'react';
import {
  ScrollView,
  View,
  Text,
  Pressable,
  Image,
  useWindowDimensions,
  StyleSheet,
} from 'react-native';
import {
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useTranslation } from 'react-i18next';
import type { RootStackParamList } from '../types';

const ink = '#173e31',
  muted = '#61746b',
  line = '#dadfd6';
function lengthInSeconds(step: string) {
  const match = step.match(
    /(\d+)\s*(?:–|-|to)?\s*(?:\d+\s*)?(hours?|hrs?|minutes?|mins?|seconds?|secs?|分钟|分鐘|小时|秒)/i
  );
  if (!match) return 0;
  return (
    Number(match[1]) *
    (/^h|小时/i.test(match[2]) ? 3600 : /^s|秒/i.test(match[2]) ? 1 : 60)
  );
}
function Action({
  label,
  onPress,
  primary = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        primary && { backgroundColor: ink, borderColor: ink },
        { opacity: disabled ? 0.4 : pressed ? 0.72 : 1 },
      ]}
    >
      <Text
        style={{
          fontSize: 15,
          color: primary ? 'white' : ink,
          fontWeight: '600',
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
type Timer = { step: number; seconds: number; end: number };
export function StepPlaybackScreen() {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const { recipe } =
    useRoute<RouteProp<RootStackParamList, 'StepPlayback'>>().params;
  const { width } = useWindowDimensions(),
    wide = width >= 880;
  const key = 'stepPlayback.progress.' + recipe.id;
  const count = recipe.steps.length;
  const [index, setIndex] = useState(0),
    [ready, setReady] = useState(false);
  const [timer, setTimer] = useState<Timer | null>(null),
    [list, setList] = useState(false);
  const scroll = useRef<ScrollView>(null);
  const railScroll = useRef<ScrollView>(null);
  const offsets = useRef<number[]>([]);
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      railScroll.current?.scrollTo({
        y: list ? 0 : Math.max(0, (offsets.current[index] || 0) - 90),
        animated: false,
      })
    );
    return () => cancelAnimationFrame(frame);
  }, [list, index, wide]);
  const step = recipe.steps[index] || '';
  const seconds = lengthInSeconds(step);
  const [awake, setAwake] = useState(false);
  useEffect(() => {
    let closed = false;
    AsyncStorage.getItem(key)
      .then((value) => {
        const saved = Number(value);
        if (!closed && Number.isInteger(saved) && saved >= 0 && saved < count)
          setIndex(saved);
      })
      .catch(() => {})
      .finally(() => {
        if (!closed) setReady(true);
      });
    return () => {
      closed = true;
    };
  }, [key, count]);
  useEffect(() => {
    if (ready) AsyncStorage.setItem(key, String(index)).catch(() => {});
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [index, ready, key]);
  useEffect(() => {
    let lock: WakeLockSentinel | undefined,
      disposed = false;
    async function request() {
      if (document.visibilityState !== 'visible' || !navigator.wakeLock) return;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (disposed) {
          await next.release();
          return;
        }
        lock = next;
        setAwake(true);
        next.addEventListener('release', () => {
          if (!disposed) setAwake(false);
        });
      } catch {
        setAwake(false);
      }
    }
    request();
    document.addEventListener('visibilitychange', request);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', request);
      void lock?.release();
    };
  }, []);
  useEffect(() => {
    function handle(e: KeyboardEvent) {
      if (!ready || e.metaKey || e.altKey || e.ctrlKey || e.shiftKey) return;
      if (e.key === 'Escape') {
        navigation.goBack();
        return;
      }
      if (
        ![
          'ArrowLeft',
          'ArrowRight',
          'ArrowUp',
          'ArrowDown',
          'PageUp',
          'PageDown',
        ].includes(e.key)
      )
        return;
      e.preventDefault();
      setIndex((n) =>
        Math.max(
          0,
          Math.min(
            count - 1,
            n +
              (['ArrowRight', 'ArrowDown', 'PageDown'].includes(e.key) ? 1 : -1)
          )
        )
      );
    }
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [navigation, count, ready]);
  const end = timer?.end;
  useEffect(() => {
    if (!end) return;
    const tick = () =>
      setTimer((t) => {
        if (!t || t.end !== end) return t;
        const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
        return { ...t, seconds: left, end: left ? end : 0 };
      });
    const interval = setInterval(tick, 500);
    return () => clearInterval(interval);
  }, [end]);
  const move = (n: number) => {
    setIndex(n);
    setList(false);
  };
  const finish = async () => {
    await AsyncStorage.removeItem(key).catch(() => {});
    navigation.goBack();
  };
  const num = (n: number) => String(n).padStart(2, '0');
  if (!count)
    return (
      <View style={styles.page}>
        <Text>{t('recipes.stepPlayback.noInstructions')}</Text>
        <Action label={t('recipes.stepPlayback.backToRecipe')} onPress={() => navigation.goBack()} />
      </View>
    );
  const rail = (
    <View style={[styles.rail, wide && { width: 300 }]}>
      {wide && (
        <Image
          source={recipeCover(recipe, 960)}
          resizeMode="cover"
          style={{
            width: '100%',
            height: 156,
            borderRadius: 16,
            backgroundColor: '#eae9df',
          }}
        />
      )}
      <View style={styles.row}>
        {[t('recipes.stepPlayback.steps'), t('recipes.stepPlayback.ingredients')].map((label, i) => (
          <Pressable
            key={label}
            accessibilityRole="button"
            accessibilityState={{ selected: list === !!i }}
            onPress={() => setList(!!i)}
            style={{
              paddingVertical: 12,
              minHeight: 44,
              justifyContent: 'center',
              borderBottomColor: ink,
              borderBottomWidth: list === !!i ? 2 : 0,
            }}
          >
            <Text
              style={{
                fontWeight: '600',
                color: list === !!i ? ink : muted,
                fontSize: 16,
              }}
            >
              {label}
            </Text>
          </Pressable>
        ))}
      </View>
      <ScrollView
        ref={railScroll}
        style={{ maxHeight: wide ? undefined : 240 }}
      >
        {list
          ? recipe.ingredients.map((item, i) => (
              <View
                key={i}
                style={[styles.item, { justifyContent: 'space-between' }]}
              >
                <Text style={{ flex: 1, color: ink, fontSize: 15 }}>
                  {item.name}
                </Text>
                <Text style={{ color: muted }}>
                  {item.quantity || ''} {item.unit}
                </Text>
              </View>
            ))
          : recipe.steps.map((s, i) => (
              <Pressable
                key={i}
                accessibilityRole="button"
                accessibilityState={{ selected: i === index }}
                accessibilityLabel={t('recipes.stepPlayback.stepLabel', { number: i + 1 })}
                onLayout={(e) => {
                  offsets.current[i] = e.nativeEvent.layout.y;
                }}
                onPress={() => move(i)}
                style={[
                  styles.item,
                  i === index && { backgroundColor: '#dceadb' },
                ]}
              >
                <Text style={{ color: muted }}>{num(i + 1)}</Text>
                <Text
                  numberOfLines={2}
                  style={{
                    fontSize: 14,
                    lineHeight: 21,
                    color: ink,
                    flex: 1,
                    fontWeight: i === index ? '600' : '400',
                  }}
                >
                  {s}
                </Text>
              </Pressable>
            ))}
      </ScrollView>
    </View>
  );
  return (
    <View style={styles.page}>
      <View
        style={{
          flex: 1,
          width: '100%',
          maxWidth: 1260,
          alignSelf: 'center',
          paddingHorizontal: wide ? 38 : 16,
          paddingVertical: wide ? 24 : 12,
          gap: wide ? 24 : 12,
        }}
      >
        <View style={[styles.row, { justifyContent: 'space-between' }]}>
          <Action label={t('recipes.stepPlayback.back')} onPress={() => navigation.goBack()} />
          <Text
            numberOfLines={2}
            style={{
              flex: 1,
              color: ink,
              fontSize: wide ? 22 : 16,
              fontFamily: 'Georgia, serif',
            }}
          >
            {recipe.title}
          </Text>
          {wide && (
            <Text style={{ color: muted }}>
              {awake ? `${t('recipes.stepPlayback.screenAwake')}  ·  ` : ''}
              {t('recipes.stepPlayback.keyboardHint')}
            </Text>
          )}
        </View>
        <View style={{ height: 4, backgroundColor: line, borderRadius: 4 }}>
          <View
            style={{
              height: 4,
              borderRadius: 4,
              backgroundColor: ink,
              width: (((index + 1) / count) * 100 + '%') as `${number}%`,
            }}
          />
        </View>
        <View style={{ flex: 1, flexDirection: 'row', gap: wide ? 34 : 0 }}>
          {wide && rail}
          <View style={{ flex: 1, minWidth: 0, gap: 16 }}>
            <ScrollView
              ref={scroll}
              contentContainerStyle={{ flexGrow: 1, gap: 24 }}
            >
              <View
                style={{
                  flexGrow: 1,
                  justifyContent: 'center',
                  padding: wide ? 40 : 20,
                  gap: 24,
                  backgroundColor: '#fff',
                  borderRadius: 22,
                  borderWidth: 1,
                  borderColor: line,
                }}
              >
                <Text style={styles.label}>
                  {t('recipes.stepPlayback.stepCounter', { current: num(index + 1), total: num(count) })}
                </Text>
                <Text
                  accessibilityLiveRegion="polite"
                  style={{
                    fontFamily: 'Georgia, serif',
                    color: ink,
                    fontSize: wide ? (step.length > 160 ? 31 : 40) : 26,
                    lineHeight: wide ? (step.length > 160 ? 43 : 52) : 36,
                  }}
                >
                  {step}
                </Text>
                <HandControl onStep={delta=>{if(ready)move(Math.max(0,Math.min(count-1,index+delta)))}}/>
                {timer ? (
                  <View style={[styles.row, { flexWrap: 'wrap' }]}>
                    <Text
                      accessibilityLiveRegion={
                        timer.seconds ? 'none' : 'polite'
                      }
                      style={{ color: ink, fontWeight: '600', fontSize: 20 }}
                    >
                      {t('recipes.stepPlayback.timerStep', { number: timer.step + 1 })} ·{' '}
                      {timer.seconds
                        ? num(Math.floor(timer.seconds / 60)) +
                          ':' +
                          num(timer.seconds % 60)
                        : t('recipes.stepPlayback.timeUp')}
                    </Text>
                    {!!timer.seconds && (
                      <Action
                        label={timer.end ? t('recipes.stepPlayback.pause') : t('recipes.stepPlayback.resume')}
                        onPress={() =>
                          setTimer({
                            ...timer,
                            end: timer.end
                              ? 0
                              : Date.now() + timer.seconds * 1000,
                          })
                        }
                      />
                    )}
                    <Action label={t('recipes.stepPlayback.clear')} onPress={() => setTimer(null)} />
                  </View>
                ) : seconds > 0 ? (
                  <View style={styles.row}>
                    <Action
                      label={t('recipes.stepPlayback.startTimer', {
                        time:
                          num(Math.floor(seconds / 60)) +
                          ':' +
                          num(seconds % 60),
                      })}
                      onPress={() =>
                        setTimer({
                          step: index,
                          seconds,
                          end: Date.now() + seconds * 1000,
                        })
                      }
                    />
                  </View>
                ) : null}
                {index + 1 < count && (
                  <View
                    style={{
                      borderTopWidth: 1,
                      borderTopColor: line,
                      paddingTop: 18,
                      gap: 8,
                    }}
                  >
                    <Text style={styles.label}>{t('recipes.stepPlayback.upNext')}</Text>
                    <Text
                      numberOfLines={2}
                      style={{ fontSize: 16, lineHeight: 24, color: muted }}
                    >
                      {recipe.steps[index + 1]}
                    </Text>
                  </View>
                )}
              </View>
              {!wide && rail}
            </ScrollView>
            <View style={[styles.row, { justifyContent: 'space-between' }]}>
              <Action
                label={t('recipes.stepPlayback.previous')}
                disabled={!ready || index === 0}
                onPress={() => move(index - 1)}
              />
              {wide && index > 0 && (
                <Action
                  label={t('recipes.stepPlayback.startOver')}
                  onPress={() => {
                    setTimer(null);
                    move(0);
                  }}
                />
              )}
              <Action
                primary
                disabled={!ready}
                label={index === count - 1 ? t('recipes.stepPlayback.finish') : t('recipes.stepPlayback.nextStep')}
                onPress={() =>
                  index === count - 1 ? void finish() : move(index + 1)
                }
              />
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#faf9f4' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  label: { fontSize: 12, color: muted, letterSpacing: 1.7, fontWeight: '700' },
  rail: { gap: 12, minHeight: 0 },
  item: {
    paddingHorizontal: 12,
    paddingVertical: 14,
    borderRadius: 10,
    gap: 14,
    flexDirection: 'row',
    alignItems: 'center',
  },
  action: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: line,
    borderRadius: 30,
    paddingHorizontal: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
import { recipeCover } from '../data/homePageData';

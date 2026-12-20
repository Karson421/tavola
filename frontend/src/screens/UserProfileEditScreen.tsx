import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useTranslation } from 'react-i18next';
import { BlurScreenWrapper, useBlurHeaderHeight } from '../components/BlurScreenWrapper';
import { DesktopFormPage } from '../components/DesktopFormPage';
import { useDesktop } from '../components/KitchenDesktop';
import { useBlurTabBarHeight } from '../navigation/BlurTabBar';
import {
  ALLERGY_OPTIONS,
  ALLERGY_NONE_LABEL,
  DIET_OPTIONS,
  Colors,
  Spacing,
  Typography,
  BorderRadius,
  mapAllergyLabelsToValues,
  mapDietLabelToValue,
} from '../constants';
import type { RootStackParamList } from '../types';
import { buildApiUrl } from '../config/api';
import { fetchDietaryPreferences } from '../services/profileService';
import { getAuthToken, getGoogleId, getUserId, DEFAULT_USER_ID, setNeedsProfileRefresh } from '../services/session';
import { saveUserProfile } from '../services/userSync';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

type ProfileForm = {
  name: string;
  email: string;
  heightCm: string;
  weightKg: string;
  dailyCalorieTarget: string;
  dietPreference: string;
  allergies: string[];
};

export function UserProfileEditScreen() {
  const navigation = useNavigation<NavigationProp>();
  const headerHeight = useBlurHeaderHeight();
  const tabBarHeight = useBlurTabBarHeight();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<ProfileForm>({
    name: '',
    email: '',
    heightCm: '',
    weightKg: '',
    dailyCalorieTarget: '',
    dietPreference: DIET_OPTIONS[0]?.label ?? '',
    allergies: [],
  });

  const loadProfile = useCallback(async () => {
    const userId = getUserId();
    const token = getAuthToken();
    if (!token || userId === DEFAULT_USER_ID) {
      setLoading(false);
      return;
    }

    try {
      const res = await fetch(buildApiUrl(`/api/users/${encodeURIComponent(userId)}`), {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const data = await res.json().catch(() => ({}));
      const user = data?.data ?? data ?? {};

      const dietary = await fetchDietaryPreferences();

      setForm({
        name: user.name ?? '',
        email: user.email ?? '',
        heightCm: user.heightCm ? String(user.heightCm) : '',
        weightKg: user.weightKg ? String(user.weightKg) : '',
        dailyCalorieTarget: user.dailyCalorieTarget ? String(user.dailyCalorieTarget) : '',
        dietPreference: dietary.diet || DIET_OPTIONS[0]?.label || '',
        allergies: dietary.allergies ?? [],
      });
    } catch (error) {
      console.error('[UserProfileEdit] load profile failed', error);
      Alert.alert(t('error'), t('profile.fetchError'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  const toggleAllergy = useCallback((label: string) => {
    setForm((prev) => {
      const isSelected = prev.allergies.includes(label);
      if (label === ALLERGY_NONE_LABEL) {
        return { ...prev, allergies: isSelected ? [] : [ALLERGY_NONE_LABEL] };
      }
      const withoutNone = prev.allergies.filter((item) => item !== ALLERGY_NONE_LABEL);
      return {
        ...prev,
        allergies: isSelected
          ? withoutNone.filter((item) => item !== label)
          : [...withoutNone, label],
      };
    });
  }, []);

  const handleSave = useCallback(async () => {
    const userId = getUserId();
    const token = getAuthToken();
    const googleId = getGoogleId();

    if (!token || userId === DEFAULT_USER_ID) {
      Alert.alert(t('error'), t('profile.notSignedIn'));
      return;
    }

    setSaving(true);
    try {
      const mappedDiet = mapDietLabelToValue(form.dietPreference) ?? undefined;
      const mappedAllergies = mapAllergyLabelsToValues(form.allergies);

      await saveUserProfile(userId, {
        name: form.name.trim(),
        email: form.email.trim() || 'demo@example.com',
        heightCm: form.heightCm ? Number(form.heightCm) : undefined,
        weightKg: form.weightKg ? Number(form.weightKg) : undefined,
        dailyCalorieTarget: form.dailyCalorieTarget ? Number(form.dailyCalorieTarget) : undefined,
        dietPreference: mappedDiet,
        allergies: mappedAllergies,
        googleIdentifier: googleId,
        token,
      });

      setNeedsProfileRefresh(true);
      Alert.alert(t('registration.alerts.saveSuccessTitle'), t('registration.alerts.saveSuccessMessage'));
      navigation.goBack();
    } catch (error) {
      console.error('[UserProfileEdit] save failed', error);
      Alert.alert(t('error'), t('registration.alerts.saveFailedMessage'));
    } finally {
      setSaving(false);
    }
  }, [form, navigation, t]);

  const headerTitle = useMemo(() => t('profile.editProfile'), [t]);
  const desktop = useDesktop();

  const formScroll = (
      <ScrollView
        contentContainerStyle={[
          styles.content,
          {
            paddingTop: desktop ? Spacing.lg : headerHeight + Spacing.md,
            paddingBottom: desktop ? 48 : tabBarHeight + insets.bottom + Spacing.lg,
          },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {loading ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator size="large" color={Colors.primary} />
          </View>
        ) : (
          <>
            <View style={styles.card}>
              <Text style={styles.heading}>{t('profile.editProfile')}</Text>
              <View style={styles.table}>
                <View style={styles.row}>
                  <Text style={styles.rowLabel}>{t('profile.name')}</Text>
                  <TextInput
                    style={styles.rowInput}
                    value={form.name}
                    onChangeText={(value) => setForm((prev) => ({ ...prev, name: value }))}
                    placeholder={t('profile.name')}
                    placeholderTextColor={Colors.textSecondary}
                  />
                </View>
                <View style={styles.row}>
                  <Text style={styles.rowLabel}>
                    {t('profile.height')} ({t('profile.heightUnit')})
                  </Text>
                  <TextInput
                    style={styles.rowInput}
                    value={form.heightCm}
                    onChangeText={(value) => setForm((prev) => ({ ...prev, heightCm: value }))}
                    placeholder="170"
                    placeholderTextColor={Colors.textSecondary}
                    keyboardType="numeric"
                  />
                </View>
                <View style={styles.row}>
                  <Text style={styles.rowLabel}>
                    {t('profile.weight')} ({t('profile.weightUnit')})
                  </Text>
                  <TextInput
                    style={styles.rowInput}
                    value={form.weightKg}
                    onChangeText={(value) => setForm((prev) => ({ ...prev, weightKg: value }))}
                    placeholder="60"
                    placeholderTextColor={Colors.textSecondary}
                    keyboardType="numeric"
                  />
                </View>
                <View style={[styles.row, styles.rowLast]}>
                  <Text style={styles.rowLabel}>
                    {t('profile.dailyCalories')} ({t('profile.caloriesUnit')})
                  </Text>
                  <TextInput
                    style={styles.rowInput}
                    value={form.dailyCalorieTarget}
                    onChangeText={(value) => setForm((prev) => ({ ...prev, dailyCalorieTarget: value }))}
                    placeholder="1800"
                    placeholderTextColor={Colors.textSecondary}
                    keyboardType="numeric"
                  />
                </View>
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.heading}>{t('dietary.labels.preference')}</Text>
              <View style={styles.chipGrid}>
                {DIET_OPTIONS.map((option) => {
                  const active = form.dietPreference === option.label;
                  return (
                    <TouchableOpacity
                      key={option.label}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() => setForm((prev) => ({ ...prev, dietPreference: option.label }))}
                      activeOpacity={0.8}
                    >
                      <Text style={[styles.chipLabel, active && styles.chipLabelActive]}>
                        {option.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <View style={styles.card}>
              <Text style={styles.heading}>{t('dietary.labels.allergens')}</Text>
              <View style={styles.chipGrid}>
                {ALLERGY_OPTIONS.map((option) => {
                  const active = form.allergies.includes(option.label);
                  return (
                    <TouchableOpacity
                      key={option.label}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() => toggleAllergy(option.label)}
                      activeOpacity={0.8}
                    >
                      <Text style={[styles.chipLabel, active && styles.chipLabelActive]}>
                        {option.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            <TouchableOpacity
              style={[styles.primaryButton, saving && styles.buttonDisabled]}
              activeOpacity={0.9}
              onPress={handleSave}
              disabled={saving}
            >
              <Text style={styles.primaryLabel}>{t('save')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.secondaryButton}
              activeOpacity={0.8}
              onPress={() => navigation.goBack()}
            >
              <Text style={styles.secondaryLabel}>{t('cancel')}</Text>
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
  );

  if (desktop) {
    return (
      <DesktopFormPage title={headerTitle} active="Profile">
        {formScroll}
      </DesktopFormPage>
    );
  }

  return (
    <BlurScreenWrapper title={headerTitle} showBackButton>
      {formScroll}
    </BlurScreenWrapper>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: Spacing.md,
    gap: Spacing.lg,
  },
  loadingWrap: {
    paddingVertical: Spacing.xl,
    alignItems: 'center',
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.xl,
    padding: Spacing.lg,
    gap: Spacing.md,
  },
  heading: {
    ...Typography.title2,
    color: Colors.text,
  },
  table: {
    borderRadius: BorderRadius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.border,
    backgroundColor: Colors.surface,
    gap: Spacing.sm,
  },
  rowLast: {
    borderBottomWidth: 0,
  },
  rowLabel: {
    ...Typography.footnote,
    color: Colors.textSecondary,
    flex: 1,
  },
  rowInput: {
    ...Typography.body,
    color: Colors.text,
    flex: 1,
    textAlign: 'right',
    paddingVertical: 0,
    paddingHorizontal: 0,
  },
  chipGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
  },
  chip: {
    borderRadius: BorderRadius.round,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    backgroundColor: Colors.background,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  chipActive: {
    backgroundColor: 'rgba(0,122,255,0.12)',
    borderColor: Colors.primary,
  },
  chipLabel: {
    ...Typography.subhead,
    color: Colors.textSecondary,
  },
  chipLabelActive: {
    color: Colors.text,
    fontWeight: '600',
  },
  primaryButton: {
    backgroundColor: Colors.text,
    borderRadius: BorderRadius.round,
    paddingVertical: Spacing.md,
    alignItems: 'center',
  },
  primaryLabel: {
    ...Typography.bodyBold,
    color: Colors.surface,
  },
  secondaryButton: {
    borderRadius: BorderRadius.round,
    paddingVertical: Spacing.md,
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  secondaryLabel: {
    ...Typography.body,
    color: Colors.text,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
});

export default UserProfileEditScreen;

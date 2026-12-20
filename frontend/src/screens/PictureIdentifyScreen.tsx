import React, { useMemo, useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Image,
  Alert,
  ActivityIndicator,
  ScrollView,
  TextInput,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors, Spacing, BorderRadius, Typography, ComponentSize } from '../constants';
import { BlurScreenWrapper, useBlurHeaderHeight } from '../components/BlurScreenWrapper';
import { ImageDropZone, type DroppedImageFile, type ImageDropErrorCode } from '../components/ImageDropZone';
import { useGrocery } from '../context/GroceryContext';
import { standardizeIngredientName } from '../utils/ingredientStandardizer';

// 规范化食材名称的 key（用于比对）
function normalizeIngredientKey(name: string): string {
  let cleaned = name.toLowerCase().trim();

  // 移除括号内容
  cleaned = cleaned.replace(/\([^)]*\)/g, '');

  // 移除常见前缀
  cleaned = cleaned.replace(/^(additional|extra|optional|more|less|some|any|a\s+|an\s+)\s+/i, '');

  // 移除 "for ..." 后缀
  cleaned = cleaned.replace(/\s+for\s+.*$/i, '');

  // 移除逗号后的描述
  cleaned = cleaned.replace(/,\s*(diced|chopped|sliced|melted|drained|mashed|boneless|skinless|ground|finely|thinly|thickly|crushed|shredded|grated|cooked|raw|fresh|frozen|canned|peeled|seeded|cored|trimmed|cleaned|washed|whole|halved|quartered|cubed|julienned|matchstick|optional|for garnish|to taste|as needed|pieces?|chunks?|slices?|diced|minced|beaten|separated|softened|chilled|warmed|condensed|nonfat|double|single|top|bottom|cut\s+into|1-.*).*$/i, '');

  // 移除末尾标点
  cleaned = cleaned.replace(/[.,;:!?]+$/, '');

  // 规范化空格
  cleaned = cleaned.replace(/\s+/g, ' ');

  // 简单复数处理
  if (cleaned.endsWith('ies') && cleaned.length > 3) {
    cleaned = cleaned.slice(0, -3) + 'y';
  } else if (cleaned.endsWith('es') && cleaned.length > 3 && !cleaned.endsWith('ses') && !cleaned.endsWith('xes') && !cleaned.endsWith('zes')) {
    cleaned = cleaned.slice(0, -2);
  } else if (cleaned.endsWith('s') && !cleaned.endsWith('ss') && cleaned.length > 1) {
    const uncountableNouns = ['rice', 'cheese', 'fish', 'bread', 'water', 'milk', 'sugar', 'salt', 'flour', 'butter', 'oil', 'vinegar', 'honey', 'yogurt', 'meat', 'chicken', 'beef', 'pork', 'lamb', 'turkey'];
    if (!uncountableNouns.includes(cleaned)) {
      cleaned = cleaned.slice(0, -1);
    }
  }

  return cleaned.trim();
}

function useSafeGrocery() {
  try {
    return useGrocery();
  } catch {
    return null;
  }
}

// Gemini runtime configuration (replace with your own key before shipping)
const GEMINI_API_KEY = process.env.EXPO_PUBLIC_GEMINI_API_KEY ?? '';
const MODEL_NAME = 'gemini-2.5-flash';
const GEMINI_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1/models/' +
  MODEL_NAME +
  ':generateContent?key=' +
  GEMINI_API_KEY;

type EditableIngredient = {
  id: string;
  originalName: string;
  standardizedName: string;
  displayName: string;
  editText: string;
  count: number;
  isEditing: boolean;
};

// Attempts to extract a JSON array shaped like [{ name, count }] from arbitrary text
function extractIngredientObjects(text: string): EditableIngredient[] {
  try {
    // Look for the first JSON array in the response
    const match = text.match(/\[(.|\n)*?\]/);
    if (!match) return [];

    const json = JSON.parse(match[0]);
    if (!Array.isArray(json)) return [];

    const cleaned: Array<{ originalName: string; count: number }> = [];
    for (const item of json) {
      const name = String((item as any).name ?? '').trim();
      let countRaw = (item as any).count;
      let count = parseInt(String(countRaw), 10);
      if (!Number.isFinite(count) || count < 0) count = 0;
      if (!name) continue;
      cleaned.push({ originalName: name, count });
    }

    // Merge duplicates so counts add up per ingredient
    const map = new Map<string, number>();
    for (const ing of cleaned) {
      const key = ing.originalName.toLowerCase();
      map.set(key, (map.get(key) ?? 0) + ing.count);
    }

    // Convert to EditableIngredient with standardized names
    return Array.from(map.entries()).map(([key, count], index) => {
      const originalName = cleaned.find(ing => ing.originalName.toLowerCase() === key)?.originalName || key;
      const standardizedName = standardizeIngredientName(originalName, true);
      return {
        id: `ingredient-${index}-${Date.now()}`,
        originalName,
        standardizedName,
        displayName: standardizedName,
        editText: standardizedName,
        count,
        isEditing: false,
      };
    });
  } catch {
    return [];
  }
}

function PictureIdentifyScreen() {
  const insets = useSafeAreaInsets();
  const headerHeight = useBlurHeaderHeight();
  const accentColor = useMemo(() => '#F7945F', []);
  const grocery = useSafeGrocery();
  const groceryItems = grocery?.items ?? [];
  const removeFromGrocery = grocery?.removeFromGrocery ?? (async () => { });
  const removeMultipleFromGrocery = grocery?.removeMultipleFromGrocery ?? (async () => { });
  const refreshItems = grocery?.refreshItems ?? (async () => { });
  const hasGroceryProvider = !!grocery;
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [ingredients, setIngredients] = useState<EditableIngredient[] | null>(null);
  const [message, setMessage] = useState('Ready when you are. Capture or upload a photo to begin.');
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isComparing, setIsComparing] = useState(false);

  // 加载标准食材缓存（用于标准化）
  useEffect(() => {
    const loadStandardIngredients = async () => {
      try {
        const { loadStandardIngredients } = await import('../utils/ingredientStandardizer');
        await loadStandardIngredients();
      } catch (error) {
        console.warn('Failed to load standard ingredients:', error);
      }
    };
    loadStandardIngredients();
  }, []);

  const identifyIngredients = async (uri: string) => {
    setIsLoading(true);
    setPhotoError(null);
    setMessage('Scanning for ingredients...');

    try {
      let base64: string;
      if (Platform.OS === 'web') {
        const blob = await (await fetch(uri)).blob();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Could not read image'));
          reader.readAsDataURL(blob);
        });
        base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      } else {
        base64 = await FileSystem.readAsStringAsync(uri, {
          encoding: 'base64' as any,
        });
      }

      const response = await fetch(GEMINI_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text:
                    'You are a precise food ingredient detector.' +
                    '\nTask:' +
                    '\n1. Look at the image.' +
                    '\n2. Detect ONLY edible food ingredients (ignore people, furniture, tableware, pets, decorations, etc.).' +
                    '\n3. For each ingredient, estimate an integer quantity "count".' +
                    '\n   - Example: 2 eggs -> { "name": "egg", "count": 2 }' +
                    '\n   - If there are many small pieces and you cannot estimate reliably, use count = 0.' +
                    '\n4. Return STRICTLY a JSON array:' +
                    '\n   [{ "name": "egg", "count": 2 }, { "name": "tomato", "count": 1 }]' +
                    '\n5. If there is NO food in the image, return [] only.' +
                    '\nDo not add any comments or extra text outside the JSON array.',
                },
                {
                  inlineData: {
                    mimeType: 'image/jpeg',
                    data: base64,
                  },
                },
              ],
            },
          ],
        }),
      });

      if (!response.ok) {
        const errorJson = await response.json().catch(() => null);
        const msg =
          errorJson?.error?.message ||
          `Gemini API Error: ${response.status} ${response.statusText}`;
        throw new Error(msg);
      }

      const data = await response.json();
      const parts = data?.candidates?.[0]?.content?.parts ?? [];
      const rawText = parts
        .map((p: any) => p.text || '')
        .join('\n')
        .trim();

      const parsed = extractIngredientObjects(rawText);
      setIngredients(parsed);

      if (parsed.length === 0) {
        setMessage('We could not find any ingredients in this frame. Try a closer shot.');
      } else {
        setMessage('Here is what we spotted. You can edit the names and quantities below.');
      }
    } catch (err: any) {
      const msg = err?.message ?? 'Unknown error';
      Alert.alert('Error', msg);
      setIngredients([]);
      setMessage(`Detection error: ${msg}`);
    } finally {
      setIsLoading(false);
    }
  };

  const takePhoto = async () => {
    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permission Denied', 'Camera permission is required.');
      return;
    }

    const result = await ImagePicker.launchCameraAsync({ quality: 0.6 });
    if (!result.canceled && result.assets && result.assets.length > 0) {
      const uri = result.assets[0].uri;
      setImageUri(uri);
      await identifyIngredients(uri);
    }
  };

  const pickImage = async () => {
    const { status } =
      await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert(
        'Permission Denied',
        'Media library permission is required.',
      );
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      quality: 0.6,
    });
    if (!result.canceled && result.assets && result.assets.length > 0) {
      const uri = result.assets[0].uri;
      setImageUri(uri);
      await identifyIngredients(uri);
    }
  };

  const handleDropImage = async (images: DroppedImageFile[]) => {
    if (isLoading) return;
    const image = images[0];
    if (!image) return;
    setImageUri(image.uri);
    await identifyIngredients(image.uri);
  };

  const handleDropImageError = (code: ImageDropErrorCode) => {
    if (code === 'size') {
      setPhotoError('That image is too large. Please choose one under 15 MB.');
    } else if (code === 'type' || code === 'empty') {
      setPhotoError('Please drop an image file (JPG, PNG, WebP, GIF).');
    }
  };

  // 更新食材名称
  const updateIngredientName = (id: string, newName: string) => {
    setIngredients((prev) =>
      prev?.map((ing) => {
        if (ing.id === id) {
          return { ...ing, editText: newName };
        }
        return ing;
      }) || null
    );
  };

  const startEditingIngredientName = (id: string) => {
    setIngredients((prev) =>
      prev?.map((ing) => {
        if (ing.id !== id) return ing;
        return {
          ...ing,
          isEditing: true,
          editText: ing.displayName,
        };
      }) || null
    );
  };

  const finalizeIngredientName = (id: string) => {
    setIngredients((prev) =>
      prev?.map((ing) => {
        if (ing.id !== id) return ing;
        const trimmed = ing.editText.trim();
        if (!trimmed) {
          return { ...ing, editText: ing.displayName, isEditing: false };
        }
        const standardized = standardizeIngredientName(trimmed, true);
        return {
          ...ing,
          originalName: trimmed,
          standardizedName: standardized,
          displayName: standardized,
          editText: standardized,
          isEditing: false,
        };
      }) || null
    );
  };

  // 更新食材数量
  const updateIngredientCount = (id: string, newCount: number) => {
    setIngredients((prev) =>
      prev?.map((ing) => {
        if (ing.id === id) {
          const count = Math.max(0, Math.floor(newCount));
          return { ...ing, count };
        }
        return ing;
      }) || null
    );
  };

  // 删除食材项
  const removeIngredient = (id: string) => {
    setIngredients((prev) => prev?.filter((ing) => ing.id !== id) || null);
  };

  // 比对并删除购物车中已满足的项
  const compareAndRemoveFromCart = async () => {
    if (!hasGroceryProvider) {
      Alert.alert('Unavailable', 'Grocery data is not available yet. Please reopen this screen.');
      return;
    }
    if (!ingredients || ingredients.length === 0) {
      Alert.alert('No Ingredients', 'Please scan ingredients first.');
      return;
    }

    // 检查购物车是否为空
    if (groceryItems.length === 0) {
      Alert.alert('Empty Cart', 'Your shopping cart is empty. Nothing to compare.');
      return;
    }

    setIsComparing(true);
    try {
      const itemsToRemove: string[] = [];
      const comparisonResults: string[] = [];

      if (__DEV__) {
        console.log('[PictureIdentify] Starting comparison with cart items:', groceryItems.length);
        console.log('[PictureIdentify] Scanned ingredients:', ingredients.map(i => `${i.standardizedName} x${i.count}`).join(', '));
      }

      // 对每个扫描的食材进行比对
      for (const scannedIng of ingredients) {
        const scannedKey = normalizeIngredientKey(scannedIng.standardizedName);
        const scannedCount = scannedIng.count;

        // 在购物车中查找匹配的食材
        for (const cartItem of groceryItems) {
          const cartKey = normalizeIngredientKey(cartItem.name);

          // 如果名称匹配（通过 normalizedKey）
          if (cartKey === scannedKey) {
            const cartQuantity = cartItem.quantity || 0;

            if (__DEV__) {
              console.log(`[PictureIdentify] Match found: "${scannedIng.standardizedName}" (scanned: ${scannedCount}) vs "${cartItem.name}" (cart: ${cartQuantity})`);
            }

            // 如果扫描的数量大于等于购物车数量，标记为删除
            if (scannedCount >= cartQuantity && cartQuantity > 0) {
              itemsToRemove.push(cartItem.id);
              comparisonResults.push(
                `✓ ${scannedIng.standardizedName}: Scanned ${scannedCount} >= Cart ${cartQuantity} → Removed from cart`
              );
            } else if (scannedCount > 0) {
              comparisonResults.push(
                `- ${scannedIng.standardizedName}: Scanned ${scannedCount} < Cart ${cartQuantity} → Kept in cart`
              );
            }
            break; // 找到匹配项后跳出内层循环
          }
        }
      }

      if (__DEV__) {
        console.log('[PictureIdentify] Items to remove:', itemsToRemove.length, itemsToRemove);
      }

      // 批量删除购物车中的项（使用批量删除函数，避免竞态条件）
      if (itemsToRemove.length > 0) {
        if (__DEV__) {
          console.log('[PictureIdentify] Removing items from cart...');
        }

        await removeMultipleFromGrocery(itemsToRemove);

        if (__DEV__) {
          console.log('[PictureIdentify] Items removed successfully');
        }

        Alert.alert(
          'Comparison Complete',
          `Removed ${itemsToRemove.length} item(s) from cart.\n\n${comparisonResults.join('\n')}`,
          [{ text: 'OK' }]
        );
      } else {
        Alert.alert(
          'Comparison Complete',
          'No items were removed from cart.\n\n' +
          (comparisonResults.length > 0
            ? comparisonResults.join('\n')
            : 'No matching items found between scanned ingredients and cart.'),
          [{ text: 'OK' }]
        );
      }
    } catch (error: any) {
      if (__DEV__) {
        console.error('[PictureIdentify] Comparison error:', error);
      }
      Alert.alert('Error', `Failed to compare with cart: ${error?.message || 'Unknown error'}`);
    } finally {
      setIsComparing(false);
    }
  };

  return (
    <BlurScreenWrapper title="Ingredient Scanner" showBackButton>
      <KeyboardAvoidingView
        style={styles.keyboardAvoiding}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={headerHeight}
      >
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingTop: headerHeight + Spacing.md,
              paddingBottom: ComponentSize.listItemMinHeight + insets.bottom,
            },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.heroCard}>
            <LinearGradient
              colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.45)']}
              style={styles.heroGradient}
            />
            <View style={styles.heroContent}>
              <Text style={[styles.heroLabel, { color: accentColor }]}>Visual AI</Text>
              <Text style={styles.heroTitle}>Spot ingredients instantly</Text>
              <Text style={styles.heroSubtitle}>
                Capture a fresh photo or upload one from your camera roll. We will highlight everything that looks edible.
              </Text>
            </View>
          </View>

          <ImageDropZone
            style={styles.panel}
            activeStyle={styles.panelDropActive}
            onDropImages={handleDropImage}
            onDropError={handleDropImageError}
            disabled={isLoading}
            multiple={false}
            overlay={
              <View style={styles.dropOverlay}>
                <Text style={styles.dropOverlayTitle}>Drop the photo to scan ingredients</Text>
              </View>
            }
          >
            <Text style={styles.panelTitle}>Choose a photo</Text>
            <Text style={styles.panelSubtitle}>
              Use your camera for a new shot or pick an image from your gallery. Clear, close images return the best results.
              {Platform.OS === 'web' ? ' You can also drag an image file here.' : ''}
            </Text>
            <View style={styles.buttonRow}>
              <TouchableOpacity
                style={[styles.primaryButton, isLoading && styles.buttonDisabled, { backgroundColor: accentColor }]}
                onPress={takePhoto}
                disabled={isLoading}
              >
                <Text style={styles.primaryLabel}>Capture photo</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.secondaryButton, isLoading && styles.buttonDisabled]}
                onPress={pickImage}
                disabled={isLoading}
              >
                <Text style={styles.secondaryLabel}>Upload image</Text>
              </TouchableOpacity>
            </View>
            {photoError ? (
              <Text style={[styles.panelSubtitle, { color: Colors.error }]} accessibilityLiveRegion="polite">{photoError}</Text>
            ) : null}
          </ImageDropZone>

          {imageUri && (
            <View style={styles.previewCard}>
              <Image source={{ uri: imageUri }} style={styles.previewImage} resizeMode="cover" />
            </View>
          )}

          <View style={styles.panel}>
            {isLoading ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator size="small" color={accentColor} />
                <Text style={styles.loadingText}>Analyzing your image...</Text>
              </View>
            ) : null}
            <Text style={styles.panelSubtitle}>{message}</Text>
          </View>

          {ingredients && ingredients.length > 0 && (
            <View style={styles.panel}>
              <View style={styles.panelHeader}>
                <Text style={styles.panelTitle}>Detected ingredients</Text>
              </View>
              <Text style={styles.panelSubtitle}>
                Tap to edit standard names and quantities. Compare with cart to remove items you already have.
              </Text>
              <View style={styles.table}>
                <View style={[styles.row, styles.headerRow]}>
                  <View style={[styles.cellBase, styles.nameCell]}>
                    <Text style={styles.headerCell}>Standard Name</Text>
                  </View>
                  <View style={[styles.cellBase, styles.countCell, styles.lastCell]}>
                    <Text style={[styles.headerCell, styles.centerText]}>Count</Text>
                  </View>
                </View>
                {ingredients.map((ing) => (
                  <View key={ing.id} style={styles.row}>
                    <View style={[styles.cellBase, styles.nameCell]}>
                      <TextInput
                        style={styles.cellInput}
                        value={ing.isEditing ? ing.editText : ing.displayName}
                        onFocus={() => startEditingIngredientName(ing.id)}
                        onChangeText={(text) => updateIngredientName(ing.id, text)}
                        onEndEditing={() => finalizeIngredientName(ing.id)}
                        placeholder="Standard name"
                        placeholderTextColor={Colors.textSecondary}
                      />
                    </View>
                    <View style={[styles.cellBase, styles.countCell, styles.lastCell]}>
                      <TextInput
                        style={[styles.cellInput, styles.centerText]}
                        value={ing.count === 0 ? '' : ing.count.toString()}
                        onChangeText={(text) => {
                          const trimmed = text.trim();
                          if (trimmed === '') {
                            updateIngredientCount(ing.id, 0);
                            return;
                          }
                          const num = parseInt(trimmed, 10);
                          if (!isNaN(num)) {
                            updateIngredientCount(ing.id, num);
                          }
                        }}
                        keyboardType="numeric"
                        placeholder="Uncertain"
                        placeholderTextColor={Colors.textSecondary}
                      />
                    </View>
                  </View>
                ))}
              </View>

              {/* 比对按钮 - 居中显示在表格下方 */}
              <TouchableOpacity
                style={[
                  styles.compareButton,
                  { backgroundColor: accentColor },
                  isComparing && styles.buttonDisabled,
                ]}
                onPress={compareAndRemoveFromCart}
                disabled={isComparing}
              >
                {isComparing ? (
                  <ActivityIndicator size="small" color={Colors.surface} />
                ) : (
                  <Text style={styles.compareButtonText}>Remove the existing ingredients</Text>
                )}
              </TouchableOpacity>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </BlurScreenWrapper>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: Spacing.md,
    gap: Spacing.lg,
  },
  keyboardAvoiding: {
    flex: 1,
  },
  heroCard: {
    height: 210,
    borderRadius: BorderRadius.xl,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: '#2F2F2F',
    justifyContent: 'flex-end',
  },
  heroGradient: {
    ...StyleSheet.absoluteFillObject,
  },
  heroContent: {
    padding: Spacing.lg,
  },
  heroLabel: {
    ...Typography.footnote,
    textTransform: 'uppercase',
    letterSpacing: 1.2,
    fontWeight: '600',
    marginBottom: Spacing.xs,
  },
  heroTitle: {
    ...Typography.title1,
    color: Colors.surface,
    marginBottom: Spacing.xs,
  },
  heroSubtitle: {
    ...Typography.body,
    color: 'rgba(255,255,255,0.75)',
  },
  panel: {
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.xl,
    borderCurve: 'continuous',
    padding: Spacing.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    gap: Spacing.sm,
  },
  panelTitle: {
    ...Typography.title2,
    color: Colors.text,
  },
  panelDropActive: {
    borderWidth: 2,
    borderColor: '#F7945F',
    backgroundColor: '#FFF8F2',
  },
  dropOverlay: {
    flex: 1,
    borderRadius: BorderRadius.xl,
    backgroundColor: 'rgba(247,148,95,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.md,
  },
  dropOverlayTitle: {
    ...Typography.bodyBold,
    color: '#8a4a1f',
    textAlign: 'center',
  },
  panelSubtitle: {
    ...Typography.body,
    color: Colors.textSecondary,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginTop: Spacing.xs,
  },
  primaryButton: {
    flex: 1,
    borderRadius: BorderRadius.md,
    paddingVertical: Spacing.md,
    alignItems: 'center',
  },
  primaryLabel: {
    ...Typography.bodyBold,
    color: Colors.surface,
  },
  secondaryButton: {
    flex: 1,
    borderRadius: BorderRadius.md,
    paddingVertical: Spacing.md,
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  secondaryLabel: {
    ...Typography.bodyBold,
    color: Colors.text,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  previewCard: {
    borderRadius: BorderRadius.xl,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: Colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  previewImage: {
    width: '100%',
    aspectRatio: 1,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  loadingText: {
    ...Typography.footnote,
    color: Colors.textSecondary,
  },
  table: {
    borderRadius: BorderRadius.lg,
    borderCurve: 'continuous',
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  row: {
    flexDirection: 'row',
    backgroundColor: Colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.border,
    minHeight: 44,
  },
  headerRow: {
    backgroundColor: 'rgba(247,148,95,0.14)',
  },
  cellBase: {
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.md,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: Colors.border,
    justifyContent: 'center',
  },
  nameCell: {
    flex: 1,
  },
  lastCell: {
    borderRightWidth: 0,
  },
  headerCell: {
    ...Typography.body,
    color: Colors.text,
    fontWeight: '600',
    textTransform: 'capitalize',
  },
  panelHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: Spacing.xs,
  },
  compareButton: {
    marginTop: Spacing.lg,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md,
    borderRadius: BorderRadius.md,
    alignSelf: 'center',
    minWidth: 200,
  },
  compareButtonText: {
    ...Typography.bodyBold,
    color: Colors.surface,
    fontSize: 15,
    textAlign: 'center',
  },
  cellInput: {
    ...Typography.body,
    color: Colors.text,
    paddingVertical: 2,
    paddingHorizontal: 0,
    margin: 0,
    minHeight: 24,
    lineHeight: 20,
    backgroundColor: 'transparent',
    borderWidth: 0,
  },
  countCell: {
    width: 104,
  },
  centerText: {
    textAlign: 'center',
    textAlignVertical: 'center',
  },
});

export { PictureIdentifyScreen };
export default PictureIdentifyScreen;

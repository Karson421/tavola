import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import {
  ImageDropZone,
  readFileAsBase64,
  type DroppedImageFile,
  type ImageDropErrorCode,
} from '../components/ImageDropZone';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { BlurScreenWrapper, useBlurHeaderHeight } from '../components/BlurScreenWrapper';
import { DesktopFormPage } from '../components/DesktopFormPage';
import { useDesktop } from '../components/KitchenDesktop';
import { Colors, Spacing, BorderRadius, Typography, ComponentSize } from '../constants';
import type { RootStackParamList } from '../types';
import { importRecipeFromUrl, createRecipe } from '../services/api/recipeApi';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

type EditableIngredient = {
  id: string;
  name: string;
  quantity: string;
  unit: string;
};

type EditableStep = {
  id: string;
  text: string;
};

type EditableRecipe = {
  title: string;
  description: string;
  servings: string;
  totalTime: string;
  calories: string;
  ingredients: EditableIngredient[];
  steps: EditableStep[];
  imageUrl?: string;
  coverLocalUri?: string;
};

type ImportMode = 'url' | 'photo' | 'manual';

type GeminiRecipeResult = {
  title?: string;
  servings?: number | string | null;
  ingredients?: string[];
  steps?: string[];
  notes?: string[];
};

// Simple local ID generator
const uuid = () => Math.random().toString(36).slice(2);

// ------- Gemini Vision: recognize recipe from image (simplified from RecipeRecognitionScreen) -------

const GEMINI_API_KEY = process.env.EXPO_PUBLIC_GEMINI_API_KEY || 'YOUR_GEMINI_API_KEY_HERE';

async function recognizeRecipeFromImageGemini(base64: string): Promise<GeminiRecipeResult> {
  if (!GEMINI_API_KEY || GEMINI_API_KEY === 'YOUR_GEMINI_API_KEY_HERE') {
    throw new Error('Please configure EXPO_PUBLIC_GEMINI_API_KEY before using image recognition.');
  }

  const url =
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=' +
    GEMINI_API_KEY;

  const prompt =
    'You are a recipe OCR assistant. From this recipe image, extract a clean structured recipe. ' +
    'Return ONLY valid JSON, no explanation. JSON format:\n' +
    '{\n' +
    '  "title": "string",\n' +
    '  "servings": number | null,\n' +
    '  "ingredients": ["string", ...],\n' +
    '  "steps": ["string", ...],\n' +
    '  "notes": ["string", ...]\n' +
    '}\n' +
    'If some fields are missing, still include them with null or an empty array.';

  const body = {
    contents: [
      {
        parts: [
          { text: prompt },
          {
            inline_data: {
              mime_type: 'image/jpeg',
              data: base64,
            },
          },
        ],
      },
    ],
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  const json = await res.json();

  if (!res.ok) {
    // eslint-disable-next-line no-console
    console.log('Gemini error:', json);
    throw new Error(json.error?.message || 'Gemini request failed.');
  }

  const text: string =
    json?.candidates?.[0]?.content?.parts?.[0]?.text ||
    json?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join('') ||
    '';

  if (!text) {
    throw new Error('Gemini returned empty content.');
  }

  let jsonText = text.trim();
  jsonText = jsonText.replace(/```json/gi, '```').replace(/```/g, '').trim();
  const firstBrace = jsonText.indexOf('{');
  const lastBrace = jsonText.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    jsonText = jsonText.slice(firstBrace, lastBrace + 1);
  }

  try {
    return JSON.parse(jsonText) as GeminiRecipeResult;
  } catch (e) {
    // eslint-disable-next-line no-console
    console.log('JSON parse error, raw text from Gemini:', text);
    throw new Error('Failed to parse JSON from Gemini response.');
  }
}

// ------- Helpers: map various results into editable state -------

const emptyEditableRecipe = (): EditableRecipe => ({
  title: '',
  description: '',
  servings: '',
  totalTime: '',
  calories: '',
  ingredients: [
    {
      id: uuid(),
      name: '',
      quantity: '',
      unit: '',
    },
  ],
  steps: [
    {
      id: uuid(),
      text: '',
    },
  ],
  imageUrl: undefined,
  coverLocalUri: undefined,
});

export function UserRecipeImportScreen() {
  const navigation = useNavigation<NavigationProp>();
  const insets = useSafeAreaInsets();
  const headerHeight = useBlurHeaderHeight();
  const desktop = useDesktop();
  const accentColor = useMemo(() => '#F7945F', []);

  const [mode, setMode] = useState<ImportMode>('url');
  const [url, setUrl] = useState('');
  const [editable, setEditable] = useState<EditableRecipe>(() => emptyEditableRecipe());
  const [isImporting, setIsImporting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [importError, setImportError] = useState<string | null>(null);
  const [coverFileName, setCoverFileName] = useState<string | null>(null);
  const [coverError, setCoverError] = useState<string | null>(null);

  // -------- URL import ----------

  const validateUrl = useCallback((value: string) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }, []);

  const handleImportFromUrl = useCallback(async () => {
    const trimmed = url.trim();
    if (!trimmed) {
      setImportError('Please enter a recipe URL.');
      return;
    }
    if (!validateUrl(trimmed)) {
      setImportError('Please provide a full URL starting with http:// or https://.');
      return;
    }

    setImportError(null);
    setIsImporting(true);
    try {
      // Use existing backend URL-import API to get structured result
      const recipe = await importRecipeFromUrl(trimmed);

      const mapped: EditableRecipe = {
        title: recipe.title,
        description: '',
        servings: '',
        totalTime: String(recipe.cookTime || ''),
        calories: String(recipe.calories || ''),
        imageUrl: recipe.image || undefined,
        coverLocalUri: undefined,
        ingredients:
          recipe.ingredients.length > 0
            ? recipe.ingredients.map((ing) => ({
                id: uuid(),
                name: ing.name,
                quantity: ing.quantity ? String(ing.quantity) : '',
                unit: ing.unit || '',
              }))
            : editable.ingredients.length
            ? editable.ingredients
            : emptyEditableRecipe().ingredients,
        steps:
          recipe.steps.length > 0
            ? recipe.steps.map((step) => ({
                id: uuid(),
                text: step,
              }))
            : editable.steps.length
            ? editable.steps
            : emptyEditableRecipe().steps,
      };

      setEditable(mapped);
      setCoverFileName(null);
      setCoverError(null);
      Alert.alert('Import complete', 'Recipe content has been loaded from the backend. You can review and adjust it below.');
    } catch (err: any) {
      // eslint-disable-next-line no-console
      console.error('URL import failed:', err);
      setImportError(err?.message || 'Import failed. Please ensure this is a public recipe page.');
    } finally {
      setIsImporting(false);
    }
  }, [editable.ingredients, editable.steps, url, validateUrl]);

  // -------- Photo import ----------

  const applyRecipeImage = useCallback(
    async (base64: string, uri: string, fileName?: string) => {
      try {
        setMode('photo');
        setImportError(null);
        setIsImporting(true);

        const recognized = await recognizeRecipeFromImageGemini(base64);

        setEditable((prev) => {
          const ingredients =
            recognized.ingredients && recognized.ingredients.length > 0
              ? recognized.ingredients.map((line) => ({
                  id: uuid(),
                  name: line,
                  quantity: '',
                  unit: '',
                }))
              : prev.ingredients.length
              ? prev.ingredients
              : emptyEditableRecipe().ingredients;

          const steps =
            recognized.steps && recognized.steps.length > 0
              ? recognized.steps.map((s) => ({
                  id: uuid(),
                  text: s,
                }))
              : prev.steps.length
              ? prev.steps
              : emptyEditableRecipe().steps;

          return {
            ...prev,
            title: recognized.title || prev.title,
            servings: recognized.servings != null ? String(recognized.servings) : prev.servings,
            ingredients,
            steps,
            coverLocalUri: uri,
          };
        });
        setCoverFileName(fileName || 'Recipe photo');
        setCoverError(null);

        Alert.alert('Image recognition complete', 'A draft recipe has been extracted from the image. Please review and adjust it below.');
      } catch (err: any) {
        // eslint-disable-next-line no-console
        console.error('Image import failed:', err);
        setImportError(err?.message || 'Image recognition failed. Please try again later or use another photo.');
      } finally {
        setIsImporting(false);
      }
    },
    [],
  );

  const handleImportFromPhoto = useCallback(
    async (from: 'camera' | 'library') => {
      try {
        const options: ImagePicker.ImagePickerOptions = {
          mediaTypes: ImagePicker.MediaTypeOptions.Images,
          quality: 0.7,
          base64: true,
        };

        const res =
          from === 'camera'
            ? await ImagePicker.launchCameraAsync(options)
            : await ImagePicker.launchImageLibraryAsync(options);

        if (res.canceled) return;

        const asset = res.assets?.[0];
        if (!asset) {
          throw new Error('No image asset returned.');
        }
        if (!asset.base64) {
          throw new Error('The selected image has no base64 data and cannot be sent to the recognition service.');
        }

        await applyRecipeImage(asset.base64, asset.uri, asset.fileName ?? undefined);
      } catch (err: any) {
        // eslint-disable-next-line no-console
        console.error('Image import failed:', err);
        setMode('photo');
        setImportError(err?.message || 'Image recognition failed. Please try again later or use another photo.');
      }
    },
    [applyRecipeImage],
  );

  const handleDropImportPhoto = useCallback(
    async (images: DroppedImageFile[]) => {
      const image = images[0];
      if (!image || isImporting) return;
      try {
        const base64 = await readFileAsBase64(image.file);
        await applyRecipeImage(base64, image.uri, image.fileName);
      } catch (err: any) {
        setMode('photo');
        setImportError(err?.message || 'That image could not be read. Please try another file.');
      }
    },
    [applyRecipeImage, isImporting],
  );

  const handleDropCover = useCallback((images: DroppedImageFile[]) => {
    const image = images[0];
    if (!image) return;
    setEditable((prev) => ({ ...prev, coverLocalUri: image.uri }));
    setCoverFileName(image.fileName);
    setCoverError(null);
  }, []);

  const handleDropImageError = useCallback((code: ImageDropErrorCode, file?: File) => {
    const message =
      code === 'size'
        ? 'That image is too large. Please choose one under 15 MB.'
        : code === 'type'
        ? 'Please drop an image file (JPG, PNG, WebP, GIF).'
        : 'No image was found in that drop.';
    if (file?.name) {
      setCoverError(`${message} (${file.name})`);
    } else {
      setCoverError(message);
    }
  }, []);

  // -------- Manual creation ----------

  const handleStartFromScratch = useCallback(() => {
    setMode('manual');
    setUrl('');
    setImportError(null);
    setEditable(emptyEditableRecipe());
  }, []);

  // -------- Cover image: choose separately ----------

  const handlePickCoverFromLibrary = useCallback(async () => {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.8,
      });
      if (res.canceled) return;
      const asset = res.assets?.[0];
      if (!asset) return;
      setEditable((prev) => ({
        ...prev,
        coverLocalUri: asset.uri,
      }));
      setCoverFileName(asset.fileName ?? 'Recipe cover');
      setCoverError(null);
    } catch {
      setCoverError('That image could not be opened. Please try another file.');
    }
  }, []);

  const handleTakeCoverPhoto = useCallback(async () => {
    try {
      const res = await ImagePicker.launchCameraAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.8,
      });
      if (res.canceled) return;
      const asset = res.assets?.[0];
      if (!asset) return;
      setEditable((prev) => ({
        ...prev,
        coverLocalUri: asset.uri,
      }));
      setCoverFileName(asset.fileName ?? 'Camera photo');
      setCoverError(null);
    } catch {
      setCoverError('That photo could not be taken. Please try again.');
    }
  }, []);

  const handleRemoveCover = useCallback(() => {
    setEditable((prev) => ({ ...prev, coverLocalUri: undefined }));
    setCoverFileName(null);
    setCoverError(null);
  }, []);

  // -------- Form editing ----------

  const updateIngredient = (id: string, patch: Partial<EditableIngredient>) => {
    setEditable((prev) => ({
      ...prev,
      ingredients: prev.ingredients.map((ing) =>
        ing.id === id
          ? {
              ...ing,
              ...patch,
            }
          : ing,
      ),
    }));
  };

  const addIngredient = () => {
    setEditable((prev) => ({
      ...prev,
      ingredients: [
        ...prev.ingredients,
        { id: uuid(), name: '', quantity: '', unit: '' },
      ],
    }));
  };

  const removeIngredient = (id: string) => {
    setEditable((prev) => ({
      ...prev,
      ingredients:
        prev.ingredients.length <= 1
          ? prev.ingredients
          : prev.ingredients.filter((ing) => ing.id !== id),
    }));
  };

  const updateStep = (id: string, text: string) => {
    setEditable((prev) => ({
      ...prev,
      steps: prev.steps.map((s) =>
        s.id === id
          ? {
              ...s,
              text,
            }
          : s,
      ),
    }));
  };

  const addStep = () => {
    setEditable((prev) => ({
      ...prev,
      steps: [...prev.steps, { id: uuid(), text: '' }],
    }));
  };

  const removeStep = (id: string) => {
    setEditable((prev) => ({
      ...prev,
      steps:
        prev.steps.length <= 1 ? prev.steps : prev.steps.filter((s) => s.id !== id),
    }));
  };

  const hasMinimalContent = useMemo(() => {
    const hasTitle = editable.title.trim().length > 0;
    const hasAnyIngredient = editable.ingredients.some((ing) => ing.name.trim().length > 0);
    const hasAnyStep = editable.steps.some((s) => s.text.trim().length > 0);
    return hasTitle && hasAnyIngredient && hasAnyStep;
  }, [editable.ingredients, editable.steps, editable.title]);

  // -------- Save (currently reuse createRecipe API) ----------

  const handleSave = useCallback(async () => {
    if (!hasMinimalContent) {
      Alert.alert('Incomplete recipe', 'Please provide a title, at least one ingredient, and at least one step before saving.');
      return;
    }

    setIsSaving(true);
    try {
      const ingredientsForApi = editable.ingredients
        .filter((ing) => ing.name.trim().length > 0)
        .map((ing) => ({
          name: ing.name.trim(),
          quantity: Number(ing.quantity) || 0,
          unit: ing.unit.trim(),
        }));

      const stepsForApi = editable.steps
        .map((s, index) => ({
          stepNumber: index + 1,
          description: s.text.trim(),
        }))
        .filter((s) => s.description && s.description.length > 0);

      await createRecipe({
        title: editable.title.trim(),
        description: editable.description.trim() || undefined,
        servings: editable.servings ? Number(editable.servings) || undefined : undefined,
        totalTime: editable.totalTime ? Number(editable.totalTime) || undefined : undefined,
        difficulty: 3,
        totalCalories: editable.calories ? Number(editable.calories) || undefined : undefined,
        imageUri: editable.imageUrl, // currently only remote URL is supported; local cover upload can be wired to backend later
        ingredients: ingredientsForApi,
        steps: stepsForApi,
      });

      Alert.alert('Saved', 'The recipe has been saved to the backend. You will see it in your recommendations and lists.', [
        {
          text: 'Back',
          onPress: () => navigation.goBack(),
        },
      ]);
    } catch (err: any) {
      // eslint-disable-next-line no-console
      console.error('Save failed:', err);
      Alert.alert('Save failed', err?.message || 'An error occurred while saving to the backend.');
    } finally {
      setIsSaving(false);
    }
  }, [editable, hasMinimalContent, navigation]);

  // -------- 渲染 ----------

  const renderModeTabs = () => (
    <View style={styles.modeTabs}>
      {[
        { key: 'url', label: 'Import from URL' },
        { key: 'photo', label: 'Import from photo' },
        { key: 'manual', label: 'Start from scratch' },
      ].map((tab) => {
        const isActive = mode === tab.key;
        return (
          <TouchableOpacity
            key={tab.key}
            style={[styles.modeTab, isActive && [styles.modeTabActive, { backgroundColor: accentColor }]]}
            onPress={() => setMode(tab.key as ImportMode)}
            activeOpacity={0.9}
          >
            <Text style={[styles.modeTabLabel, isActive && styles.modeTabLabelActive]}>
              {tab.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );

  const renderUrlPanel = () => (
    <View style={styles.sectionCard}>
      <Text style={styles.sectionTitle}>1. Import from recipe URL</Text>
      <Text style={styles.sectionSubtitle}>
        Paste a public recipe URL. The backend will extract Schema.org metadata and pre-fill the editable form below.
      </Text>
      <View style={styles.inputRow}>
        <TextInput
          style={styles.urlInput}
          placeholder="https://example.com/your-favourite-recipe"
          placeholderTextColor={Colors.textSecondary}
          value={url}
          onChangeText={(text) => {
            setUrl(text);
            setImportError(null);
          }}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          editable={!isImporting && !isSaving}
        />
        <TouchableOpacity
          style={[
            styles.urlButton,
            (isImporting || !url.trim()) && styles.urlButtonDisabled,
          ]}
          onPress={handleImportFromUrl}
          disabled={isImporting || !url.trim()}
        >
          {isImporting ? (
            <ActivityIndicator color={Colors.surface} />
          ) : (
            <Text style={styles.urlButtonLabel}>Import</Text>
          )}
        </TouchableOpacity>
      </View>
      {importError ? (
        <Text style={styles.errorText}>{importError}</Text>
      ) : (
        <Text style={styles.helperText}>
          The backend also records this import in a dedicated imported-recipes table, so it can be debugged or audited later.
        </Text>
      )}
    </View>
  );

  const renderPhotoPanel = () => (
    <ImageDropZone
      style={styles.sectionCard}
      activeStyle={styles.sectionCardDropActive}
      onDropImages={handleDropImportPhoto}
      onDropError={handleDropImageError}
      disabled={isImporting || isSaving}
      multiple={false}
      overlay={
        <View style={styles.dropOverlay}>
          <Text style={styles.dropOverlayTitle}>Drop the recipe photo to recognize it</Text>
        </View>
      }
    >
      <Text style={styles.sectionTitle}>2. Import from photo</Text>
      <Text style={styles.sectionSubtitle}>
        Capture a screenshot or a paper recipe, or choose an image from your library. Gemini will try to extract a structured recipe draft.
        {Platform.OS === 'web' ? ' You can also drag an image file onto this card.' : ''}
      </Text>
      <View style={styles.buttonRow}>
        <TouchableOpacity
          style={[styles.primaryButton, isImporting && styles.buttonDisabled]}
          onPress={() => handleImportFromPhoto('camera')}
          disabled={isImporting}
        >
          <Text style={styles.primaryButtonLabel}>Capture & recognize</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.secondaryButton, isImporting && styles.buttonDisabled]}
          onPress={() => handleImportFromPhoto('library')}
          disabled={isImporting}
        >
          <Text style={styles.secondaryButtonLabel}>Pick from library</Text>
        </TouchableOpacity>
      </View>
      {editable.coverLocalUri ? (
        <View style={styles.coverPreview}>
          <Image
            source={{ uri: editable.coverLocalUri }}
            style={styles.coverImage}
            resizeMode="cover"
          />
        </View>
      ) : null}
    </ImageDropZone>
  );

  const renderManualPanel = () => (
    <View style={styles.sectionCard}>
      <Text style={styles.sectionTitle}>3. Create from scratch</Text>
      <Text style={styles.sectionSubtitle}>
        If you prefer not to import, you can start from a completely blank recipe and type everything manually.
      </Text>
      <TouchableOpacity
        style={styles.outlineButton}
        onPress={handleStartFromScratch}
        activeOpacity={0.9}
      >
        <Text style={styles.outlineButtonLabel}>Clear all fields and start fresh</Text>
      </TouchableOpacity>
    </View>
  );

  const renderCoverPanel = () => (
    <ImageDropZone
      style={styles.sectionCard}
      activeStyle={styles.sectionCardDropActive}
      onDropImages={handleDropCover}
      onDropError={handleDropImageError}
      disabled={isSaving}
      multiple={false}
      overlay={
        <View style={styles.dropOverlay}>
          <Text style={styles.dropOverlayTitle}>Drop the image to set it as the cover</Text>
        </View>
      }
    >
      <Text style={styles.sectionTitle}>Recipe cover image</Text>
      <Text style={styles.sectionSubtitle}>
        Use the image URL returned by the URL import, or capture / pick a local photo as the visual cover. Local covers are client-only for now; upload to the backend can be wired in later.
        {Platform.OS === 'web' ? ' Drag an image file here or click to choose one from your files.' : ''}
      </Text>
      <View style={styles.buttonRow}>
        <TouchableOpacity
          style={[styles.secondaryButton, styles.flex1]}
          onPress={handlePickCoverFromLibrary}
        >
          <Text style={styles.secondaryButtonLabel}>Pick cover from library</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.secondaryButton, styles.flex1]} onPress={handleTakeCoverPhoto}>
          <Text style={styles.secondaryButtonLabel}>Capture cover photo</Text>
        </TouchableOpacity>
      </View>
      {coverError ? (
        <Text style={styles.errorText} accessibilityLiveRegion="polite">{coverError}</Text>
      ) : null}
      <View style={styles.coverRow}>
        {(editable.coverLocalUri || editable.imageUrl) ? (
          <Image
            source={{ uri: editable.coverLocalUri || editable.imageUrl }}
            style={styles.coverThumb}
            resizeMode="cover"
          />
        ) : (
          <View style={[styles.coverThumb, styles.coverPlaceholder]}>
            <Text style={styles.coverPlaceholderLabel}>No cover selected</Text>
          </View>
        )}
        <View style={styles.coverMeta}>
          {editable.coverLocalUri ? (
            <>
              <Text style={styles.coverFileName} numberOfLines={2}>
                {coverFileName || 'Local cover selected'}
              </Text>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Remove cover image"
                style={styles.removeCoverButton}
                onPress={handleRemoveCover}
              >
                <Text style={styles.removeCoverLabel}>Remove cover</Text>
              </TouchableOpacity>
            </>
          ) : editable.imageUrl ? (
            <Text style={styles.remoteUrlLabel} numberOfLines={2}>
              Image URL imported from web: {editable.imageUrl}
            </Text>
          ) : (
            <Text style={styles.remoteUrlLabel}>No remote image URL available yet</Text>
          )}
        </View>
      </View>
    </ImageDropZone>
  );

  const renderFormPanel = () => (
    <View style={styles.sectionCard}>
      <Text style={styles.sectionTitle}>4. Review and edit recipe</Text>
      <Text style={styles.sectionSubtitle}>
        All changes stay local to this screen until you tap “Save recipe” at the bottom. You can freely adjust any field before committing it.
      </Text>

      {/* Basic information */}
      <View style={styles.fieldGroup}>
        <Text style={styles.fieldLabel}>Title *</Text>
        <TextInput
          style={styles.textInput}
          value={editable.title}
          onChangeText={(text) => setEditable((prev) => ({ ...prev, title: text }))}
          placeholder="e.g. Tomato Egg Noodles"
          placeholderTextColor={Colors.textSecondary}
        />
      </View>

      <View style={styles.fieldGroup}>
        <Text style={styles.fieldLabel}>Short description</Text>
        <TextInput
          style={[styles.textInput, styles.multilineInput]}
          multiline
          value={editable.description}
          onChangeText={(text) => setEditable((prev) => ({ ...prev, description: text }))}
          placeholder="Optionally describe what makes this recipe special or add notes."
          placeholderTextColor={Colors.textSecondary}
        />
      </View>

      <View style={styles.inlineFields}>
        <View style={styles.inlineField}>
          <Text style={styles.fieldLabel}>Servings</Text>
          <TextInput
            style={styles.textInput}
            keyboardType="number-pad"
            value={editable.servings}
            onChangeText={(text) => setEditable((prev) => ({ ...prev, servings: text }))}
            placeholder="2"
            placeholderTextColor={Colors.textSecondary}
          />
        </View>
        <View style={styles.inlineField}>
          <Text style={styles.fieldLabel}>Total time (minutes)</Text>
          <TextInput
            style={styles.textInput}
            keyboardType="number-pad"
            value={editable.totalTime}
            onChangeText={(text) => setEditable((prev) => ({ ...prev, totalTime: text }))}
            placeholder="30"
            placeholderTextColor={Colors.textSecondary}
          />
        </View>
        <View style={styles.inlineField}>
          <Text style={styles.fieldLabel}>Total calories (kcal)</Text>
          <TextInput
            style={styles.textInput}
            keyboardType="number-pad"
            value={editable.calories}
            onChangeText={(text) => setEditable((prev) => ({ ...prev, calories: text }))}
            placeholder="500"
            placeholderTextColor={Colors.textSecondary}
          />
        </View>
      </View>

      {/* Ingredients */}
      <View style={styles.fieldGroup}>
        <View style={styles.fieldHeaderRow}>
          <Text style={styles.fieldLabel}>Ingredients *</Text>
          <TouchableOpacity onPress={addIngredient}>
            <Text style={styles.linkLabel}>+ Add row</Text>
          </TouchableOpacity>
        </View>
        {editable.ingredients.map((ing) => (
          <View key={ing.id} style={styles.ingredientRow}>
            <TextInput
              style={[styles.textInput, styles.ingredientNameInput]}
              placeholder="Ingredient name, e.g. egg"
              placeholderTextColor={Colors.textSecondary}
              value={ing.name}
              onChangeText={(text) => updateIngredient(ing.id, { name: text })}
            />
            <TextInput
              style={[styles.textInput, styles.ingredientQtyInput]}
              placeholder="Qty"
              placeholderTextColor={Colors.textSecondary}
              keyboardType="number-pad"
              value={ing.quantity}
              onChangeText={(text) => updateIngredient(ing.id, { quantity: text })}
            />
            <TextInput
              style={[styles.textInput, styles.ingredientUnitInput]}
              placeholder="Unit"
              placeholderTextColor={Colors.textSecondary}
              value={ing.unit}
              onChangeText={(text) => updateIngredient(ing.id, { unit: text })}
            />
            <TouchableOpacity onPress={() => removeIngredient(ing.id)} style={styles.removeChip}>
              <Text style={styles.removeChipLabel}>−</Text>
            </TouchableOpacity>
          </View>
        ))}
      </View>

      {/* Steps */}
      <View style={styles.fieldGroup}>
        <View style={styles.fieldHeaderRow}>
          <Text style={styles.fieldLabel}>Steps *</Text>
          <TouchableOpacity onPress={addStep}>
            <Text style={styles.linkLabel}>+ Add step</Text>
          </TouchableOpacity>
        </View>
        {editable.steps.map((s, index) => (
          <View key={s.id} style={styles.stepRow}>
            <Text style={styles.stepIndex}>{index + 1}.</Text>
            <TextInput
              style={[styles.textInput, styles.stepInput]}
              multiline
              placeholder="Describe what to do in this step"
              placeholderTextColor={Colors.textSecondary}
              value={s.text}
              onChangeText={(text) => updateStep(s.id, text)}
            />
            <TouchableOpacity onPress={() => removeStep(s.id)} style={styles.removeChip}>
              <Text style={styles.removeChipLabel}>−</Text>
            </TouchableOpacity>
          </View>
        ))}
      </View>
    </View>
  );

  const disabledSave = !hasMinimalContent || isSaving || isImporting;

  const formBody = (
    <>
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: desktop ? Spacing.lg : headerHeight + Spacing.md,
            paddingBottom: ComponentSize.listItemMinHeight + insets.bottom + Spacing.md,
          },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {renderModeTabs()}
        {renderUrlPanel()}
        {renderPhotoPanel()}
        {renderManualPanel()}
        {renderCoverPanel()}
        {renderFormPanel()}
      </ScrollView>
      <View style={[styles.footer, desktop && { position: 'relative', backgroundColor: 'transparent' }]}>
        <TouchableOpacity
          style={[styles.saveButton, disabledSave && styles.buttonDisabled]}
          onPress={handleSave}
          disabled={disabledSave}
          activeOpacity={0.9}
        >
          {isSaving ? (
            <ActivityIndicator color={Colors.surface} />
          ) : (
            <Text style={styles.saveButtonLabel}>
              {hasMinimalContent
                ? 'Save recipe'
                : 'Provide a title, at least one ingredient and one step to enable saving'}
            </Text>
          )}
        </TouchableOpacity>
      </View>
    </>
  );

  if (desktop) {
    return (
      <DesktopFormPage title="Import or create recipe" active="Discover">
        {formBody}
      </DesktopFormPage>
    );
  }

  return (
    <BlurScreenWrapper title="Import or create recipe" showBackButton>
      {formBody}
    </BlurScreenWrapper>
  );
}

export default UserRecipeImportScreen;

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: Spacing.md,
    gap: Spacing.md,
  },
  modeTabs: {
    flexDirection: 'row',
    borderRadius: BorderRadius.round,
    backgroundColor: Colors.background,
    padding: 2,
    marginBottom: Spacing.xs,
  },
  modeTab: {
    flex: 1,
    borderRadius: BorderRadius.round,
    paddingVertical: Spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeTabActive: {
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  modeTabLabel: {
    ...Typography.subhead,
    color: Colors.textSecondary,
  },
  modeTabLabelActive: {
    color: Colors.surface,
    fontWeight: '600',
  },
  sectionCard: {
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.xl,
    borderCurve: 'continuous',
    padding: Spacing.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    gap: Spacing.sm,
  },
  sectionTitle: {
    ...Typography.title2,
    color: Colors.text,
  },
  sectionSubtitle: {
    ...Typography.body,
    color: Colors.textSecondary,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  urlInput: {
    flex: 1,
    ...Typography.body,
    color: Colors.text,
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.md,
    borderRadius: BorderRadius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    backgroundColor: Colors.background,
  },
  urlButton: {
    height: ComponentSize.listItemMinHeight,
    paddingHorizontal: Spacing.md,
    borderRadius: BorderRadius.lg,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F7945F',
  },
  urlButtonDisabled: {
    opacity: 0.6,
  },
  urlButtonLabel: {
    ...Typography.bodyBold,
    color: Colors.surface,
  },
  errorText: {
    ...Typography.footnote,
    color: Colors.error,
  },
  helperText: {
    ...Typography.footnote,
    color: Colors.textSecondary,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  primaryButton: {
    flex: 1,
    borderRadius: BorderRadius.md,
    paddingVertical: Spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#222',
  },
  primaryButtonLabel: {
    ...Typography.bodyBold,
    color: Colors.surface,
  },
  secondaryButton: {
    flex: 1,
    borderRadius: BorderRadius.md,
    paddingVertical: Spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    backgroundColor: Colors.surface,
  },
  secondaryButtonLabel: {
    ...Typography.bodyBold,
    color: Colors.text,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  coverPreview: {
    marginTop: Spacing.sm,
    borderRadius: BorderRadius.lg,
    overflow: 'hidden',
    height: 180,
    backgroundColor: Colors.background,
  },
  coverImage: {
    width: '100%',
    height: '100%',
  },
  outlineButton: {
    borderRadius: BorderRadius.md,
    paddingVertical: Spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  outlineButtonLabel: {
    ...Typography.bodyBold,
    color: Colors.text,
  },
  fieldGroup: {
    marginTop: Spacing.sm,
    gap: Spacing.xs,
  },
  fieldLabel: {
    ...Typography.subhead,
    color: Colors.text,
  },
  fieldHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  textInput: {
    borderRadius: BorderRadius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    ...Typography.body,
    color: Colors.text,
    backgroundColor: Colors.background,
  },
  multilineInput: {
    minHeight: 80,
    textAlignVertical: 'top',
  },
  inlineFields: {
    flexDirection: 'row',
    gap: Spacing.sm,
    marginTop: Spacing.sm,
  },
  inlineField: {
    flex: 1,
  },
  linkLabel: {
    ...Typography.footnote,
    color: Colors.primary,
  },
  ingredientRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: Spacing.xs,
    gap: Spacing.xs,
  },
  ingredientNameInput: {
    flex: 3,
  },
  ingredientQtyInput: {
    flex: 1.2,
  },
  ingredientUnitInput: {
    flex: 1.2,
  },
  removeChip: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.background,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  removeChipLabel: {
    ...Typography.footnote,
    color: Colors.textSecondary,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: Spacing.xs,
    gap: Spacing.xs,
  },
  stepIndex: {
    ...Typography.body,
    color: Colors.textSecondary,
    width: 18,
    textAlign: 'right',
    paddingTop: Spacing.sm,
  },
  stepInput: {
    flex: 1,
    minHeight: 40,
    textAlignVertical: 'top',
  },
  coverRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    marginTop: Spacing.sm,
  },
  coverThumb: {
    width: 72,
    height: 72,
    borderRadius: BorderRadius.lg,
    backgroundColor: Colors.background,
  },
  coverPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
  },
  coverPlaceholderLabel: {
    ...Typography.footnote,
    color: Colors.textSecondary,
  },
  remoteUrlLabel: {
    flex: 1,
    ...Typography.footnote,
    color: Colors.textSecondary,
  },
  sectionCardDropActive: {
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
  coverMeta: {
    flex: 1,
    gap: Spacing.xs,
    alignItems: 'flex-start',
  },
  coverFileName: {
    ...Typography.footnote,
    color: Colors.text,
  },
  removeCoverButton: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: Spacing.sm,
    borderRadius: BorderRadius.round,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.border,
    backgroundColor: Colors.background,
  },
  removeCoverLabel: {
    ...Typography.footnote,
    fontWeight: '600',
    color: Colors.text,
  },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: Spacing.md,
    paddingBottom: Spacing.md,
    paddingTop: Spacing.sm,
    backgroundColor: Colors.background,
  },
  saveButton: {
    borderRadius: BorderRadius.round,
    paddingVertical: Spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F7945F',
  },
  saveButtonLabel: {
    ...Typography.bodyBold,
    color: Colors.surface,
  },
  flex1: {
    flex: 1,
  },
});


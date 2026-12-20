import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Image,
  ActivityIndicator,
  ScrollView,
  TouchableOpacity,
  Alert,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { BlurScreenWrapper, useBlurHeaderHeight } from '../components/BlurScreenWrapper';
import {
  ImageDropZone,
  readFileAsBase64,
  type DroppedImageFile,
  type ImageDropErrorCode,
} from '../components/ImageDropZone';

type RecipeResult = {
  title?: string;
  servings?: number | string | null;
  ingredients?: string[];
  steps?: string[];
  notes?: string[];
};

// 🔑 Prefer: set EXPO_PUBLIC_GEMINI_API_KEY in your env
const GEMINI_API_KEY = process.env.EXPO_PUBLIC_GEMINI_API_KEY ?? '';

/**
 * (Optional) Local Python OCR API base URL example.
 * When you have a Python backend, you can set something like:
 *
 *   http://192.168.0.100:8000/ocr/recipe
 *   http://10.0.2.2:8000/ocr/recipe    // for Android emulator
 *
 * and make sure it returns the same JSON structure as RecipeResult.
 */
// const LOCAL_OCR_URL = 'http://192.168.0.100:8000/ocr/recipe';

// =================== Gemini Vision implementation ===================

// Call Gemini Vision with a base64 image and return a structured recipe
async function recognizeRecipeFromImageGemini(base64: string): Promise<RecipeResult> {
  if (!GEMINI_API_KEY || GEMINI_API_KEY === 'YOUR_GEMINI_API_KEY_HERE') {
    throw new Error('Please configure GEMINI_API_KEY (EXPO_PUBLIC_GEMINI_API_KEY or hardcode it).');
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

  // Try to extract pure JSON from the response
  let jsonText = text.trim();

  // Remove ```json or ``` fences if present
  jsonText = jsonText.replace(/```json/gi, '```').replace(/```/g, '').trim();

  // Last fallback: keep only from first "{" to last "}"
  const firstBrace = jsonText.indexOf('{');
  const lastBrace = jsonText.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    jsonText = jsonText.slice(firstBrace, lastBrace + 1);
  }

  let parsed: RecipeResult;
  try {
    parsed = JSON.parse(jsonText);
  } catch (e) {
    console.log('JSON parse error, raw text:', text);
    throw new Error('Failed to parse JSON from Gemini response.');
  }

  return parsed;
}

// =================== Python implementation ===================

/**
 * Example: call your own local Python OCR API.
 * Make sure your Python server:
 *   - listens on LOCAL_OCR_URL
 *   - accepts JSON: { "image_base64": "..." }
 *   - returns JSON compatible with RecipeResult
 *
 * Uncomment this function and the call site in runRecognition() when ready.
 */
// async function recognizeRecipeFromImageLocal(base64: string): Promise<RecipeResult> {
//   if (!LOCAL_OCR_URL) {
//     throw new Error('Please configure LOCAL_OCR_URL for your Python backend.');
//   }
//
//   const res = await fetch(LOCAL_OCR_URL, {
//     method: 'POST',
//     headers: { 'Content-Type': 'application/json' },
//     body: JSON.stringify({ image_base64: base64 }),
//   });
//
//   if (!res.ok) {
//     const errText = await res.text();
//     console.log('Local OCR error:', errText);
//     throw new Error('Local OCR request failed.');
//   }
//
//   const json = await res.json();
//   // Optionally validate / normalize json here if needed
//   return json as RecipeResult;
// }

// ==================================================================

/**
 * Recipe Recognition Screen
 * - Take photo / pick from gallery
 * - Send to Gemini Vision to recognize recipe
 * - (Optional) can switch to a local Python OCR later
 * - Display structured result
 */
export function RecipeRecognitionScreen() {
  const headerHeight = useBlurHeaderHeight();

  const [imageUri, setImageUri] = useState<string | null>(null);
  const [result, setResult] = useState<RecipeResult | null>(null);
  const [rawJson, setRawJson] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);

  const [permissionStatus, requestPermission] = ImagePicker.useCameraPermissions();

  async function ensureCameraPermission() {
    if (!permissionStatus) {
      const { status } = await requestPermission();
      return status === 'granted';
    }
    if (!permissionStatus.granted) {
      const { status } = await requestPermission();
      if (status !== 'granted') {
        Alert.alert('Permission required', 'Camera permission is needed to take photos.');
        return false;
      }
    }
    return true;
  }

  async function handleDropImage(images: DroppedImageFile[]) {
    if (loading) return;
    const image = images[0];
    if (!image) return;
    try {
      setDropError(null);
      setResult(null);
      setRawJson('');
      setImageUri(image.uri);
      const base64 = await readFileAsBase64(image.file);
      await runRecognition(base64);
    } catch (err: any) {
      console.error(err);
      setDropError(err?.message || 'That image could not be read. Please try another file.');
    }
  }

  function handleDropImageError(code: ImageDropErrorCode) {
    setDropError(
      code === 'size'
        ? 'That image is too large. Please choose one under 15 MB.'
        : 'Please drop an image file (JPG, PNG, WebP, GIF).'
    );
  }

  async function handlePickFromLibrary() {
    try {
      setResult(null);
      setRawJson('');
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.7,
        base64: true,
      });

      if (res.canceled) return;
      const asset = res.assets?.[0];
      if (!asset) return;

      setImageUri(asset.uri);
      if (!asset.base64) {
        Alert.alert('Error', 'Selected image has no base64 data.');
        return;
      }

      await runRecognition(asset.base64);
    } catch (err: any) {
      console.error(err);
      Alert.alert('Error', err.message || 'Failed to pick image.');
    }
  }

  async function handleTakePhoto() {
    try {
      const ok = await ensureCameraPermission();
      if (!ok) return;

      setResult(null);
      setRawJson('');
      const res = await ImagePicker.launchCameraAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.7,
        base64: true,
      });

      if (res.canceled) return;
      const asset = res.assets?.[0];
      if (!asset) return;

      setImageUri(asset.uri);
      if (!asset.base64) {
        Alert.alert('Error', 'Captured image has no base64 data.');
        return;
      }

      await runRecognition(asset.base64);
    } catch (err: any) {
      console.error(err);
      Alert.alert('Error', err.message || 'Failed to take photo.');
    }
  }

  async function runRecognition(base64: string) {
    try {
      setLoading(true);

      // ===== ACTIVE: Gemini Vision =====
      const recipe = await recognizeRecipeFromImageGemini(base64);

      // ===== OPTIONAL: switch to local Python later =====
      // const recipe = await recognizeRecipeFromImageLocal(base64);

      setResult(recipe);
      setRawJson(JSON.stringify(recipe, null, 2));
    } catch (err: any) {
      console.error(err);
      Alert.alert('Recognition failed', err.message || 'Please try again.');
    } finally {
      setLoading(false);
    }
  }

  function renderRecipe() {
    if (!result) {
      return (
        <Text style={styles.placeholderText}>
          No recipe recognized yet. Take a photo or pick an image to start.
        </Text>
      );
    }

    const { title, servings, ingredients, steps, notes } = result;

    return (
      <View style={styles.recipeContainer}>
        {title ? <Text style={styles.recipeTitle}>{title}</Text> : null}
        {servings ? (
          <Text style={styles.recipeMeta}>Servings: {String(servings)}</Text>
        ) : null}

        {ingredients && ingredients.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Ingredients</Text>
            {ingredients.map((item, idx) => (
              <Text key={idx} style={styles.listItem}>
                • {item}
              </Text>
            ))}
          </View>
        )}

        {steps && steps.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Steps</Text>
            {steps.map((step, idx) => (
              <Text key={idx} style={styles.listItem}>
                {idx + 1}. {step}
              </Text>
            ))}
          </View>
        )}

        {notes && notes.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Notes</Text>
            {notes.map((note, idx) => (
              <Text key={idx} style={styles.listItem}>
                - {note}
              </Text>
            ))}
          </View>
        )}
      </View>
    );
  }

  return (
    <BlurScreenWrapper title="Recipe Identify">
      <View style={[styles.container, { paddingTop: headerHeight }]}>
        {/* Top buttons */}
        <ImageDropZone
          style={styles.dropZone}
          activeStyle={styles.dropZoneActive}
          onDropImages={handleDropImage}
          onDropError={handleDropImageError}
          disabled={loading}
          multiple={false}
          overlay={
            <View style={styles.dropOverlay}>
              <Text style={styles.dropOverlayTitle}>Drop the recipe photo to recognize it</Text>
            </View>
          }
        >
          <View style={styles.buttonRow}>
            <TouchableOpacity style={[styles.button, loading && styles.buttonDisabled]} onPress={handleTakePhoto} disabled={loading}>
              <Text style={styles.buttonText}>Take Photo</Text>
            </TouchableOpacity>

            <TouchableOpacity style={[styles.buttonSecondary, loading && styles.buttonDisabled]} onPress={handlePickFromLibrary} disabled={loading}>
              <Text style={styles.buttonText}>Pick from Gallery</Text>
            </TouchableOpacity>
          </View>
          {dropError ? (
            <Text style={styles.dropError} accessibilityLiveRegion="polite">{dropError}</Text>
          ) : null}
        </ImageDropZone>

        {/* Image preview */}
        {imageUri && (
          <View style={styles.imageContainer}>
            <Image source={{ uri: imageUri }} style={styles.image} resizeMode="contain" />
          </View>
        )}

        {/* Loading indicator */}
        {loading && (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" />
            <Text style={styles.loadingText}>Recognizing recipe...</Text>
          </View>
        )}

        {/* Result + raw JSON */}
        <ScrollView style={styles.resultScroll} contentContainerStyle={styles.resultContent}>
          {renderRecipe()}

          {rawJson ? (
            <View style={styles.rawJsonContainer}>
              <Text style={styles.rawJsonTitle}>Raw JSON</Text>
              <Text style={styles.rawJsonText}>{rawJson}</Text>
            </View>
          ) : null}
        </ScrollView>
      </View>
    </BlurScreenWrapper>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: 16,
  },
  buttonRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
    marginTop: 8,
  },
  dropZone: {
    borderRadius: 16,
  },
  dropZoneActive: {
    borderWidth: 2,
    borderColor: '#417550',
    backgroundColor: '#eef4e8',
  },
  dropOverlay: {
    flex: 1,
    borderRadius: 16,
    backgroundColor: 'rgba(65,117,80,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
  },
  dropOverlayTitle: {
    color: '#173e31',
    fontWeight: '700',
    fontSize: 15,
    textAlign: 'center',
  },
  dropError: {
    color: '#b42318',
    fontSize: 13,
    marginBottom: 8,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  button: {
    flex: 1,
    backgroundColor: '#222',
    paddingVertical: 10,
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: 999,
    alignItems: 'center',
    marginRight: 6,
  },
  buttonSecondary: {
    flex: 1,
    backgroundColor: '#555',
    paddingVertical: 10,
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: 999,
    alignItems: 'center',
    marginLeft: 6,
  },
  buttonText: {
    color: '#fff',
    fontWeight: '600',
  },
  imageContainer: {
    width: '100%',
    height: 220,
    borderRadius: 12,
    overflow: 'hidden',
    marginBottom: 12,
    backgroundColor: '#eee',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  loadingContainer: {
    alignItems: 'center',
    marginVertical: 8,
  },
  loadingText: {
    marginTop: 6,
    fontSize: 14,
    color: '#555',
  },
  resultScroll: {
    flex: 1,
    marginTop: 8,
  },
  resultContent: {
    paddingBottom: 32,
  },
  placeholderText: {
    fontSize: 14,
    color: '#888',
    textAlign: 'center',
    marginTop: 16,
  },
  recipeContainer: {
    backgroundColor: 'rgba(255,255,255,0.9)',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
  },
  recipeTitle: {
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 4,
    color: '#111',
  },
  recipeMeta: {
    fontSize: 14,
    color: '#555',
    marginBottom: 8,
  },
  section: {
    marginTop: 8,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 4,
    color: '#222',
  },
  listItem: {
    fontSize: 14,
    color: '#333',
    marginBottom: 2,
  },
  rawJsonContainer: {
    backgroundColor: '#111',
    borderRadius: 12,
    padding: 10,
  },
  rawJsonTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#fff',
    marginBottom: 4,
  },
  rawJsonText: {
    fontSize: 12,
    color: '#eee',
    fontFamily: 'monospace',
  },
});

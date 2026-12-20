import { generateCover } from '../services/recipeCovers';
import { devModeSections, featuredRecipe } from '../data/homePageData';
import { DEV_MODE } from '../config/devMode';
import {Action, desk, useDesktop, useCopy} from '../components/KitchenDesktop';
import { API_CONFIG } from '../config/api';
import React, { useState, useCallback, useRef, useMemo, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Platform,
  FlatList,
  Image,
  Keyboard,
  Linking,
  LayoutChangeEvent,
  KeyboardAvoidingView,
  ScrollView,
  Animated,
  Dimensions,
} from 'react-native';
import type { ColorValue } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList, Recipe } from '../types';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import MaskedView from '@react-native-masked-view/masked-view';
import { easeGradient } from 'react-native-easing-gradient';
import { SymbolView } from 'expo-symbols';
import { X, PaperPlaneTilt, Camera } from 'phosphor-react-native';
import * as ImagePicker from 'expo-image-picker';
import { File } from 'expo-file-system/next';
import { Colors, Spacing, BorderRadius, Typography } from '../constants';
import Markdown from 'react-native-markdown-display';
import { useGrocery } from '../context/GroceryContext';
import { useToast } from '../context/ToastContext';
import { GroceryReviewBottomSheet } from '../components/GroceryReviewBottomSheet';
import { ImageDropZone, type DroppedImageFile, type ImageDropErrorCode } from '../components/ImageDropZone';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

// Pre-set decorative emojis for grocery card (fixed 12 items, 2 rows of 6)
const DECORATIVE_EMOJIS = [
  '🥚', '🍅', '🍗', '🍚', '🧅', '🧄',
  '🥦', '🥕', '🥛', '🧀', '🍋', '🌿',
];

// Staggered opacity values for visual interest (not linear gradient)
const DECORATIVE_OPACITIES = [
  1.0, 0.7, 0.9, 0.6, 0.85, 0.75,
  0.8, 0.65, 0.95, 0.55, 0.7, 0.6,
];

// Convert image URI to base64 using new expo-file-system API
async function imageUriToBase64(uri: string): Promise<string> {
  if (Platform.OS === 'web') {
    const img = new window.Image();
    img.src = uri;
    await img.decode();
    const scale = Math.min(1, 1440 / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1,Math.round(img.width * scale));
    canvas.height = Math.max(1,Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Image conversion failed');
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/jpeg',0.82).split(',')[1];
  }
  const file = new File(uri);
  const base64 = await file.base64();
  return base64;
}

// Claude API content types for vision
type ClaudeImageContent = {
  type: 'image';
  source: { type: 'base64'; media_type: 'image/jpeg'; data: string };
};
type ClaudeTextContent = { type: 'text'; text: string };
type ClaudeContent = ClaudeImageContent | ClaudeTextContent;
type ClaudeMessage = { role: 'user' | 'assistant'; content: string | ClaudeContent[] };

const CLAUDE_API_URL = API_CONFIG.BASE_URL + '/api/kitchen/chat';

// Function to call Claude API with streaming support (supports vision)
function callClaudeAPI(
  messages: ClaudeMessage[],
  onChunk: (text: string) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', CLAUDE_API_URL);

    xhr.setRequestHeader('Content-Type', 'application/json');

    let fullText = '';
    let lastProcessedIndex = 0;

    xhr.onprogress = () => {
      const newData = xhr.responseText.substring(lastProcessedIndex);
      const end = newData.lastIndexOf('\n');
      if (end < 0) return;
      lastProcessedIndex += end + 1;

      const lines = newData.slice(0,end).split('\n');
      for (const line of lines) {
        if (line.startsWith('data: ')) {
          const data = line.slice(6).trim();
          if (!data || data === '[DONE]') continue;
          try {
            const parsed = JSON.parse(data);
            const text = parsed.choices?.[0]?.delta?.content ?? parsed.delta?.text;
            if (text) {
              fullText += text;
              onChunk(fullText);
            }
          } catch {
            // Skip invalid JSON lines
          }
        }
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(fullText);
      } else {
        if (xhr.status === 429) {
          let tier = 'site';
          try { tier = JSON.parse(xhr.responseText).tier || tier; } catch {}
          return reject(new Error('daily_limit:' + tier));
        }
        reject(new Error(`API error ${xhr.status}: ${xhr.responseText}`));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network error'));
    };

    xhr.send(JSON.stringify({

      max_tokens: 1024,

      messages: messages.slice(-10),
      stream: true,
    }));
  });
}

const HEADER_HEIGHT = 48;
const GRADIENT_EXTRA = 25;

// Header gradient: black=show, transparent=hide (top to bottom, fades out at bottom)
const headerGradient = easeGradient({
  colorStops: {
    0: { color: 'rgba(0,0,0,0.99)' },
    0.5: { color: 'black' },
    1: { color: 'transparent' },
  },
});

const headerMaskColors = (
  headerGradient.colors.length >= 2 ? headerGradient.colors : ['black', 'transparent']
) as unknown as readonly [ColorValue, ColorValue, ...ColorValue[]];
const headerMaskLocations = (
  headerGradient.locations.length >= 2 ? headerGradient.locations : [0, 1]
) as unknown as readonly [number, number, ...number[]];

// Bottom gradient: transparent=hide, black=show (top to bottom, fades in from top)
const bottomGradient = easeGradient({
  colorStops: {
    0: { color: 'transparent' },
    0.5: { color: 'black' },
    1: { color: 'rgba(0,0,0,0.99)' },
  },
});

const bottomMaskColors = (
  bottomGradient.colors.length >= 2 ? bottomGradient.colors : ['transparent', 'black']
) as unknown as readonly [ColorValue, ColorValue, ...ColorValue[]];
const bottomMaskLocations = (
  bottomGradient.locations.length >= 2 ? bottomGradient.locations : [0, 1]
) as unknown as readonly [number, number, ...number[]];

interface AIRecipe {
  generating?: boolean;
  id: string;
  title: string;
  image: string;
  difficulty: 1 | 2 | 3 | 4 | 5;
  prepTime: number;
  cookTime: number;
  calories: number;
  ingredients: { name: string; quantity: number; unit: string }[];
  steps: string[];
}

interface AIGroceryItem {
  name: string;
  quantity?: number;
  unit?: string;
  emoji?: string;
}

interface ParsedAIResponse {
  message: string;
  recipes?: AIRecipe[];
  grocery?: AIGroceryItem[];
}

function parseAIResponse(text: string): ParsedAIResponse | null {
  // Try to extract JSON from markdown code block
  const jsonMatch = text.match(/```json\s*([\s\S]*?)\s*```/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[1]);
      // Handle recipe suggestions
      if (parsed.recipes && Array.isArray(parsed.recipes)) {
        return {
          message: parsed.message || '',
          recipes: parsed.recipes.map((r: any, idx: number) => ({
            id: `ai-recipe-${Date.now()}-${idx}`,
            title: r.title || 'Untitled Recipe',
            image: '', // Will be generated
            difficulty: Math.min(5, Math.max(1, r.difficulty || 2)) as 1|2|3|4|5,
            prepTime: r.prepTime || 10,
            cookTime: r.cookTime || 20,
            calories: r.calories || 300,
            ingredients: r.ingredients || [],
            steps: r.steps || [],
          })),
        };
      }
      // Handle grocery suggestions
      if (parsed.grocery && Array.isArray(parsed.grocery)) {
        return {
          message: parsed.message || '',
          grocery: parsed.grocery.map((g: any) => ({
            name: g.name || 'Unknown',
            quantity: g.quantity,
            unit: g.unit,
            emoji: g.emoji,
          })),
        };
      }
    } catch (e) {
      console.log('Failed to parse AI JSON:', e);
    }
  }
  return null;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  images?: string[];
  contextRecipe?: Recipe; // Attached recipe for context
  isThinking?: boolean;
  recipes?: AIRecipe[];
  grocery?: AIGroceryItem[]; // Grocery suggestions
  groceryConfirmed?: boolean; // Whether grocery was added
}


// Animated thinking dots component
function ThinkingDots() {
  const dot1 = useRef(new Animated.Value(0.4)).current;
  const dot2 = useRef(new Animated.Value(0.4)).current;
  const dot3 = useRef(new Animated.Value(0.4)).current;

  useEffect(() => {
    const animate = () => {
      Animated.loop(
        Animated.stagger(160, [
          Animated.sequence([
            Animated.timing(dot1, { toValue: 1, duration: 400, useNativeDriver: true }),
            Animated.timing(dot1, { toValue: 0.4, duration: 400, useNativeDriver: true }),
          ]),
          Animated.sequence([
            Animated.timing(dot2, { toValue: 1, duration: 400, useNativeDriver: true }),
            Animated.timing(dot2, { toValue: 0.4, duration: 400, useNativeDriver: true }),
          ]),
          Animated.sequence([
            Animated.timing(dot3, { toValue: 1, duration: 400, useNativeDriver: true }),
            Animated.timing(dot3, { toValue: 0.4, duration: 400, useNativeDriver: true }),
          ]),
        ])
      ).start();
    };
    animate();
  }, [dot1, dot2, dot3]);

  return (
    <View style={styles.thinkingDots}>
      <Animated.View style={[styles.dot, { opacity: dot1 }]} />
      <Animated.View style={[styles.dot, { opacity: dot2 }]} />
      <Animated.View style={[styles.dot, { opacity: dot3 }]} />
    </View>
  );
}

// Recipe card dimensions - fit 2 cards per row with gap
const RECIPE_CARD_GAP = 12;
const RECIPE_CARD_WIDTH = (Math.min(SCREEN_WIDTH,880) - Spacing.md * 2 - RECIPE_CARD_GAP) / 2;
const RECIPE_CARD_HEIGHT = RECIPE_CARD_WIDTH * (SCREEN_WIDTH >= 800 ? 0.93 : 1.28);

function formatTime(minutes: number): string {
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  return `${minutes}m`;
}

interface AIRecipeCardProps {
  recipe: AIRecipe;
  onPress: () => void;
}

function AIRecipeCard({ recipe, onPress }: AIRecipeCardProps) {
  const totalTime = recipe.prepTime + recipe.cookTime;

  return (
    <TouchableOpacity style={styles.recipeCard} onPress={onPress} activeOpacity={0.9}>
      {recipe.image ? (
        <Image source={{ uri: recipe.image }} style={styles.recipeCardImage} />
      ) : (
        <View style={styles.recipeCardPlaceholder}>
          <Text style={styles.recipeCardPlaceholderText}>{recipe.generating ? 'Preparing cover…' : 'LARDER  /  RECIPE'}</Text>
        </View>
      )}
      <LinearGradient
        colors={['transparent', 'rgba(16,12,7,0.78)']}
        style={styles.recipeCardGradient}
      />
      <View style={styles.recipeCardContent}>
        <Text style={styles.recipeCardTitle} numberOfLines={2}>
          {recipe.title}
        </Text>
        <View style={styles.recipeCardMeta}>
          <View style={styles.difficultyContainer}>
            {[1, 2, 3, 4, 5].map((level) => (
              <View
                key={level}
                style={[
                  styles.difficultyCapsule,
                  level <= recipe.difficulty && styles.difficultyCapsuleActive,
                ]}
              />
            ))}
          </View>
          <Text style={styles.recipeCardTime}>{formatTime(totalTime)}</Text>
        </View>
      </View>
      <View style={styles.recipeCardBorder} pointerEvents="none" />
    </TouchableOpacity>
  );
}

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

const aiMarkdownStyles = StyleSheet.create({
  body: {
    color: Colors.textSecondary,
    fontSize: 16,
    lineHeight: 22,
  },
  paragraph: {
    marginTop: 0,
    marginBottom: 8,
  },
  heading1: {
    fontSize: 22,
    fontWeight: '700',
    color: Colors.text,
    marginTop: 0,
    marginBottom: 8,
  },
  heading2: {
    fontSize: 20,
    fontWeight: '600',
    color: Colors.text,
    marginTop: 12,
    marginBottom: 6,
  },
  heading3: {
    fontSize: 18,
    fontWeight: '600',
    color: Colors.text,
    marginTop: 10,
    marginBottom: 4,
  },
  link: {
    color: Colors.primary,
  },
  code_inline: {
    backgroundColor: 'rgba(0,0,0,0.06)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  code_block: {
    backgroundColor: 'rgba(0,0,0,0.06)',
    padding: 10,
    borderRadius: 10,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  fence: {
    backgroundColor: 'rgba(0,0,0,0.06)',
    padding: 10,
    borderRadius: 10,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
});

type AIModalRouteProp = RouteProp<RootStackParamList, 'AIModal'>;

export function AIModalScreen() {
  const { t } = useTranslation();
  const navigation = useNavigation<NavigationProp>();
  const route = useRoute<AIModalRouteProp>();
  const insets = useSafeAreaInsets();
  const inputRef = useRef<TextInput>(null);
  const flatListRef = useRef<FlatList>(null);
  const { addMultipleToGrocery } = useGrocery();
  const { showToast } = useToast();

  // Get params from navigation (if coming from recipe detail or compare pantry)
  const contextRecipe = route.params?.recipe;
  const initialImages = route.params?.images;
  const autoSendPrompt = route.params?.autoSendPrompt;

  const desktop = useDesktop();
  const copy = useCopy();
  const [limited,setLimited] = useState('');
  const contact = process.env.EXPO_PUBLIC_DEMO_EMAIL?.trim() || 'sunkarson@muse.ai';
  const [ready,setReady] = useState<boolean|null>(null);
  useEffect(()=>{
    fetch(API_CONFIG.BASE_URL+'/api/preview/status').then(r=>r.ok?r.json():null)
      .then(data=>setReady(data?.ai ?? (DEV_MODE ? false : null))).catch(()=>setReady(DEV_MODE ? false : null));
  },[]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [inputFocused, setInputFocused] = useState(false);
  const [selectedImages, setSelectedImages] = useState<string[]>(initialImages || []);
  const [attachError, setAttachError] = useState<string | null>(null);
  const autoSendTriggeredRef = useRef(false);
  const [inputHeight, setInputHeight] = useState(24);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [bottomContentHeight, setBottomContentHeight] = useState(0);
  const [attachedRecipe, setAttachedRecipe] = useState<Recipe | null>(contextRecipe || null);

  // Grocery review modal state
  const [groceryReviewVisible, setGroceryReviewVisible] = useState(false);
  const [groceryReviewItems, setGroceryReviewItems] = useState<AIGroceryItem[]>([]);
  const [groceryReviewMessageId, setGroceryReviewMessageId] = useState<string | null>(null);

  // Track which grocery cards have been confirmed (permanent state)
  const [confirmedGroceryIds, setConfirmedGroceryIds] = useState<Set<string>>(new Set());

  const hasText = inputText.trim().length > 0;
  const hasImages = selectedImages.length > 0;
  const hasRecipe = attachedRecipe !== null;
  const hasContent = hasText || hasImages || hasRecipe;
  const isEmptyState = messages.length === 0 || (ready === false && DEV_MODE);
  const [ingredient, setIngredient] = useState('chicken');
  const sampleRecipes = useMemo(() => {
    const catalogue = [featuredRecipe, ...devModeSections.flatMap(section => section.data)];
    const unique = new Map(catalogue.map(recipe => [recipe.id, recipe]));
    return [...unique.values()].filter(recipe =>
      recipe.ingredients.some(item => item.name.toLowerCase().includes(ingredient))
    ).slice(0, 3);
  }, [ingredient]);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates.height);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const handleBottomContentLayout = useCallback((e: LayoutChangeEvent) => {
    const nextHeight = e.nativeEvent.layout.height;
    setBottomContentHeight((prev) => (Math.abs(prev - nextHeight) > 1 ? nextHeight : prev));
  }, []);

  const handleClose = useCallback(() => {
    navigation.goBack();
  }, [navigation]);

  const handleMarkdownLinkPress = useCallback((url: string) => {
    const isWebUrl = url.startsWith('https://') || url.startsWith('http://');
    if (isWebUrl) {
      Linking.openURL(url).catch(() => {});
    }
    return false;
  }, []);

  const handleCameraPress = useCallback(async () => {
    setAttachError(null);
    try {
      if (Platform.OS === 'web') {
        const result = await ImagePicker.launchImageLibraryAsync({mediaTypes:['images'],quality:0.8});
        if (!result.canceled && result.assets[0]?.uri) {
          setSelectedImages(prev => [...prev, result.assets[0].uri].slice(0, 4));
        }
        return;
      }
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') return;

      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        quality: 0.8,
      });

      if (!result.canceled && result.assets[0]) {
        setSelectedImages((prev) => [...prev, result.assets[0].uri].slice(0, 4));
      }
    } catch {
      setAttachError(copy('This photo could not be opened. Try another image.', '无法打开这张照片，请尝试其他图片。'));
    }
  }, [copy]);

  const handleDropImages = useCallback((images: DroppedImageFile[]) => {
    setAttachError(null);
    const next = [...selectedImages, ...images.map((image) => image.uri)];
    if (next.length > 4) {
      setAttachError(copy('You can attach up to 4 photos.', '最多只能添加 4 张照片。'));
    }
    setSelectedImages(next.slice(0, 4));
  }, [copy, selectedImages]);

  const handleDropImageError = useCallback((code: ImageDropErrorCode) => {
    if (code === 'type' || code === 'empty') {
      setAttachError(copy('Please drop an image file (JPG, PNG, WebP, GIF).', '请拖入图片文件（JPG、PNG、WebP、GIF）。'));
    } else if (code === 'size') {
      setAttachError(copy('That image is too large. Please choose one under 15 MB.', '图片太大了，请选择小于 15 MB 的图片。'));
    }
  }, [copy]);

  const handleRemoveImage = useCallback((uri: string) => {
    setSelectedImages((prev) => prev.filter((img) => img !== uri));
    setAttachError(null);
  }, []);

  // For inverted FlatList, we reverse the messages so newest appears at bottom
  const invertedMessages = useMemo(() => [...messages].reverse(), [messages]);

  // Auto-send function for compare pantry mode
  const handleComparePantry = useCallback(async (
    images: string[],
    recipe: Recipe
  ) => {
    // User-visible message (simple and friendly)
    const displayMessage = `Help me check what's in my fridge for "${recipe.title}"`;

    // Detailed prompt for AI (not shown to user)
    const aiPrompt = `Look at this photo of my fridge/pantry. I want to cook "${recipe.title}" which needs these ingredients: ${recipe.ingredients.map((i) => i.name).join(', ')}.

Please:
1. Identify which ingredients from the recipe I already have (visible in the photo)
2. List only the MISSING ingredients that I need to buy

IMPORTANT: Respond with a grocery JSON block containing ONLY the missing ingredients:
\`\`\`json
{
  "message": "I found [X] ingredients in your fridge. You still need these items:",
  "grocery": [
    {"name": "ingredient name", "quantity": 1, "unit": "piece", "emoji": "🥕"}
  ]
}
\`\`\``;

    const newMessage: ChatMessage = {
      id: Date.now().toString(),
      role: 'user',
      content: displayMessage,
      images: images.length > 0 ? images : undefined,
      contextRecipe: recipe,
    };

    // Add user message
    setMessages((prev) => [...prev, newMessage]);
    setInputText('');
    setSelectedImages([]);
    setAttachedRecipe(null);

    // Add thinking indicator
    const assistantId = (Date.now() + 1).toString();
    setMessages((prev) => [...prev, {
      id: assistantId,
      role: 'assistant',
      content: '',
      isThinking: true,
    }]);

    try {
      // Build message for API (with vision support)
      const apiMessages: ClaudeMessage[] = [];

      // Add user message with images and AI prompt
      const content: ClaudeContent[] = [];
      for (const uri of images) {
        try {
          const base64 = await imageUriToBase64(uri);
          content.push({
            type: 'image',
            source: { type: 'base64', media_type: 'image/jpeg', data: base64 },
          });
        } catch (e) {
          throw new Error('Could not read image');
        }
      }
      content.push({ type: 'text', text: aiPrompt });
      apiMessages.push({ role: 'user', content });

      // Call Claude API with streaming
      const fullResponse = await callClaudeAPI(apiMessages, (streamedText) => {
        const hasJson = streamedText.includes('```json');
        if (!hasJson && streamedText.length > 0) {
          setMessages((prev) => {
            const updated = [...prev];
            const idx = updated.findIndex((m) => m.id === assistantId);
            if (idx !== -1) {
              updated[idx] = {
                ...updated[idx],
                content: streamedText,
                isThinking: false,
              };
            }
            return updated;
          });
        }
      });

      // After streaming completes, check for grocery JSON
      const parsed = parseAIResponse(fullResponse);

      if (parsed && parsed.grocery && parsed.grocery.length > 0) {
        // Show grocery suggestion card
        setMessages((prev) => {
          const updated = [...prev];
          const idx = updated.findIndex((m) => m.id === assistantId);
          if (idx !== -1) {
            updated[idx] = {
              ...updated[idx],
              content: parsed.message,
              grocery: parsed.grocery,
              groceryConfirmed: false,
              isThinking: false,
            };
          }
          return updated;
        });
      } else {
        // No grocery JSON - show the response without JSON block
        let fallbackContent = fullResponse;
        const jsonMatch = fullResponse.match(/```json[\s\S]*?```/);
        if (jsonMatch) {
          fallbackContent = fullResponse.replace(jsonMatch[0], '').trim();
        }
        setMessages((prev) => {
          const updated = [...prev];
          const idx = updated.findIndex((m) => m.id === assistantId);
          if (idx !== -1) {
            updated[idx] = {
              ...updated[idx],
              content: fallbackContent || '',
              isThinking: false,
            };
          }
          return updated;
        });
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('daily_limit:')) {
        const tier = error.message.split(':')[1];
        setLimited(tier);
        if (tier === 'site') setReady(false);
        setMessages(previous => previous.filter(m => m.id !== assistantId));
        return;
      }
      if (DEV_MODE && error instanceof Error && /Network error|API error 5/.test(error.message)) {
        setReady(false);
        setMessages(previous => previous.filter(m => m.id !== assistantId));
        return;
      }
      console.error('Kitchen API error:', error);
      setMessages((prev) => {
        const updated = [...prev];
        const idx = updated.findIndex((m) => m.id === assistantId);
        if (idx !== -1) {
          updated[idx] = {
            ...updated[idx],
            content: copy("Sorry, I couldn't process your request. Please try again.", '抱歉，没能处理你的请求，请再试一次。'),
            isThinking: false,
          };
        }
        return updated;
      });
    }
  }, []);

  // Auto-send message when coming from compare pantry mode
  useEffect(() => {
    if (autoSendPrompt === 'comparePantry' && initialImages && initialImages.length > 0 && contextRecipe && !autoSendTriggeredRef.current) {
      autoSendTriggeredRef.current = true;
      // Trigger the send after a short delay to ensure UI is ready
      setTimeout(() => {
        handleComparePantry(initialImages, contextRecipe);
      }, 300);
    }
  }, [autoSendPrompt, initialImages, contextRecipe, handleComparePantry]);

  const handleSend = useCallback(async () => {
    if (!hasContent || messages.some((message) => message.isThinking)) return;

    const userContent = inputText.trim();
    const currentImages = hasImages ? [...selectedImages] : [];
    const currentRecipe = attachedRecipe;
    const newMessage: ChatMessage = {
      id: Date.now().toString(),
      role: 'user',
      content: userContent,
      images: currentImages.length > 0 ? currentImages : undefined,
      contextRecipe: currentRecipe || undefined,
    };

    // Add user message
    setMessages((prev) => [...prev, newMessage]);
    setInputText('');
    setSelectedImages([]);
    setAttachedRecipe(null);
    setInputHeight(24);

    // Add thinking indicator
    const assistantId = (Date.now() + 1).toString();
    setMessages((prev) => [...prev, {
      id: assistantId,
      role: 'assistant',
      content: '',
      isThinking: true,
    }]);

    try {
      // Build message history for API (with vision support)
      const apiMessages: ClaudeMessage[] = [];

      // Carry recent text forward without re-uploading old photos on every turn.
      for (const msg of messages.slice(-6)) {
        if (!msg.isThinking && msg.content?.trim()) {
          apiMessages.push({role: msg.role, content: msg.content.slice(0, 450)});
        }
      }

      // Build context text including recipe if attached
      let contextText = userContent;
      if (currentRecipe) {
        const recipeContext = `[Discussing recipe: "${currentRecipe.title}"
Prep: ${currentRecipe.prepTime} min, Cook: ${currentRecipe.cookTime} min, Calories: ${currentRecipe.calories}
Ingredients: ${currentRecipe.ingredients.map((i: { name: string; quantity?: number; unit?: string }) => `${i.quantity || ''} ${i.unit || ''} ${i.name}`.trim()).join(', ')}
Steps: ${currentRecipe.steps.join(' → ')}]

${userContent || 'Tell me more about this recipe.'}`;
        contextText = recipeContext;
      }

      // Add current user message (with images if any)
      if (currentImages.length > 0) {
        const content: ClaudeContent[] = [];
        for (const uri of currentImages) {
          try {
            const base64 = await imageUriToBase64(uri);
            console.log('[Vision] Image loaded, base64 length:', base64.length, 'bytes');
            content.push({
              type: 'image',
              source: { type: 'base64', media_type: 'image/jpeg', data: base64 },
            });
          } catch (e) {
            throw new Error('Could not read image');
          }
        }
        content.push({ type: 'text', text: contextText || 'What can I make with this?' });
        apiMessages.push({ role: 'user', content });
      } else {
        apiMessages.push({ role: 'user', content: contextText });
      }

      const fullResponse = await callClaudeAPI(apiMessages, (streamedText) => {
        // Check if this is a non-recipe response (no JSON block detected)
        const hasJson = streamedText.includes('```json');
        if (!hasJson && streamedText.length > 0) {
          // Show streaming text for non-recipe responses
          setMessages((prev) => {
            const updated = [...prev];
            const idx = updated.findIndex((m) => m.id === assistantId);
            if (idx !== -1) {
              updated[idx] = {
                ...updated[idx],
                content: streamedText,
                isThinking: false,
              };
            }
            return updated;
          });
        }
        // For recipe responses, keep showing thinking dots (isThinking: true)
      });

      // After streaming completes, check for recipe or grocery JSON
      const parsed = parseAIResponse(fullResponse);

      if (parsed && parsed.recipes && parsed.recipes.length > 0) {
        const recipes = parsed.recipes.map((r,index) => ({...r, generating: index < 2}));
        setMessages(prev => prev.map(m => m.id === assistantId
          ? {...m, content: parsed.message, recipes, isThinking: false} : m));
        for (const recipe of recipes.slice(0,2)) {
          void generateCover(recipe).then(image => {
            setMessages(prev => prev.map(m => m.id !== assistantId ? m : {
              ...m, recipes: m.recipes?.map(r => r.id === recipe.id
                ? {...r, image, generating:false} : r),
            }));
          });
        }
      } else if (parsed && parsed.grocery && parsed.grocery.length > 0) {
        // Show grocery suggestion card
        setMessages((prev) => {
          const updated = [...prev];
          const idx = updated.findIndex((m) => m.id === assistantId);
          if (idx !== -1) {
            updated[idx] = {
              ...updated[idx],
              content: parsed.message,
              grocery: parsed.grocery,
              groceryConfirmed: false,
              isThinking: false,
            };
          }
          return updated;
        });
      } else {
        // Parsing failed or no recipes/grocery - show the response without JSON block
        let fallbackContent = fullResponse;
        const jsonMatch = fullResponse.match(/```json[\s\S]*?```/);
        if (jsonMatch) {
          fallbackContent = fullResponse.replace(jsonMatch[0], '').trim();
        }
        setMessages((prev) => {
          const updated = [...prev];
          const idx = updated.findIndex((m) => m.id === assistantId);
          if (idx !== -1) {
            updated[idx] = {
              ...updated[idx],
              content: fallbackContent || '',
              isThinking: false,
            };
          }
          return updated;
        });
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('daily_limit:')) {
        const tier = error.message.split(':')[1];
        setLimited(tier);
        if (tier === 'site') setReady(false);
        setMessages(previous => previous.filter(m => m.id !== assistantId));
        return;
      }
      if (DEV_MODE && error instanceof Error && /Network error|API error 5/.test(error.message)) {
        setReady(false);
        setMessages(previous => previous.filter(m => m.id !== assistantId));
        return;
      }
      console.error('Kitchen API error:', error);
      // Update with error message
      setMessages((prev) => {
        const updated = [...prev];
        const idx = updated.findIndex((m) => m.id === assistantId);
        if (idx !== -1) {
          updated[idx] = {
            ...updated[idx],
            content: copy("Sorry, I couldn't process your request. Please try again.", '抱歉，没能处理你的请求，请再试一次。'),
            isThinking: false,
          };
        }
        return updated;
      });
    }
  }, [hasContent, hasImages, inputText, selectedImages, messages]);

  const handleRecipePress = useCallback((recipe: AIRecipe) => {
    // Convert AIRecipe to Recipe type for navigation
    const fullRecipe: Recipe = {
      id: recipe.id,
      title: recipe.title,
      image: recipe.image,
      difficulty: recipe.difficulty,
      prepTime: recipe.prepTime,
      cookTime: recipe.cookTime,
      calories: recipe.calories,
      rating: 4.5,
      ingredients: recipe.ingredients,
      steps: recipe.steps,
    };
    navigation.navigate('AIRecipeDetail', { recipe: fullRecipe });
  }, [navigation]);

  const handleGroceryConfirm = useCallback(async (messageId: string, groceryItems: AIGroceryItem[]) => {
    // Add items to grocery list
    await addMultipleToGrocery(
      groceryItems.map(item => ({
        name: item.name,
        quantity: item.quantity,
        unit: item.unit,
      }))
    );

    // Mark as confirmed (permanent)
    setConfirmedGroceryIds(prev => new Set(prev).add(messageId));

    // Show toast notification
    showToast({
      title: copy('Added to Grocery List', '已加入购物清单'),
      subtitle: copy(
        `${groceryItems.length} item${groceryItems.length === 1 ? '' : 's'}`,
        `${groceryItems.length} 种食材`
      ),
      icon: 'check',
    });
  }, [addMultipleToGrocery, showToast, copy]);

  // Open grocery review modal
  const handleOpenGroceryReview = useCallback((messageId: string, groceryItems: AIGroceryItem[]) => {
    setGroceryReviewMessageId(messageId);
    setGroceryReviewItems([...groceryItems]);
    setGroceryReviewVisible(true);
  }, []);

  // Remove item from review list and update message's grocery array
  const handleRemoveGroceryReviewItem = useCallback((index: number) => {
    setGroceryReviewItems((prev) => prev.filter((_, i) => i !== index));

    // Also update the message's grocery array so card count updates
    if (groceryReviewMessageId) {
      setMessages((prevMessages) => {
        const updated = [...prevMessages];
        const msgIdx = updated.findIndex((m) => m.id === groceryReviewMessageId);
        if (msgIdx !== -1 && updated[msgIdx].grocery) {
          updated[msgIdx] = {
            ...updated[msgIdx],
            grocery: updated[msgIdx].grocery!.filter((_, i) => i !== index),
          };
        }
        return updated;
      });
    }
  }, [groceryReviewMessageId]);

  // Confirm from review modal (receives items from bottom sheet)
  const handleConfirmFromReview = useCallback(async (items: AIGroceryItem[]) => {
    if (!groceryReviewMessageId || items.length === 0) return;

    await handleGroceryConfirm(groceryReviewMessageId, items);
    setGroceryReviewVisible(false);
    setGroceryReviewItems([]);
    setGroceryReviewMessageId(null);
  }, [groceryReviewMessageId, handleGroceryConfirm]);

  // Close review modal
  const handleCloseGroceryReview = useCallback(() => {
    setGroceryReviewVisible(false);
    setGroceryReviewItems([]);
    setGroceryReviewMessageId(null);
  }, []);

  const renderMessage = useCallback(({ item, index }: { item: ChatMessage; index: number }) => {
    const isUser = item.role === 'user';
    const isBottomMost = index === 0;

    if (item.isThinking) {
      return (
        <View style={[styles.messageRow, isBottomMost && keyboardHeight > 0 && styles.messageRowBottomTight]}>
          <View style={styles.thinkingBubble}>
            <ThinkingDots />
          </View>
        </View>
      );
    }

    return (
      <View
        style={[
          styles.messageRow,
          isUser && styles.messageRowUser,
          isBottomMost && keyboardHeight > 0 && styles.messageRowBottomTight,
        ]}
      >
        {/* Attached media in message */}
        {(item.images?.length || item.contextRecipe) && (
          item.images?.length ? (
            // Has photos: show all as uniform images (recipe image + photos)
            <View style={styles.messageMediaContainer}>
              {item.contextRecipe && (
                <Image
                  source={item.contextRecipe.localImage || { uri: item.contextRecipe.image }}
                  style={styles.messageMediaImage}
                />
              )}
              {item.images.map((uri, index) => (
                <Image key={index} source={{ uri }} style={styles.messageMediaImage} />
              ))}
            </View>
          ) : (
            // Only recipe, no photos: show full card with title
            item.contextRecipe && (
              <View style={styles.messageRecipeCard}>
                <Image
                  source={item.contextRecipe.localImage || { uri: item.contextRecipe.image }}
                  style={styles.messageRecipeCardImage}
                />
                <Text style={styles.messageRecipeCardTitle} numberOfLines={2}>{item.contextRecipe.title}</Text>
              </View>
            )
          )
        )}
        {item.content.length > 0 && (
          isUser ? (
            <View style={[styles.messageBubble, styles.userBubble]}>
              <Text style={[styles.messageText, styles.userText]}>{item.content}</Text>
            </View>
          ) : (
            <View style={styles.aiMarkdownContainer}>
              <Markdown style={aiMarkdownStyles} onLinkPress={handleMarkdownLinkPress}>
                {item.content}
              </Markdown>
            </View>
          )
        )}
        {/* Recipe cards */}
        {item.recipes && item.recipes.length > 0 && (
          <View style={styles.recipeCardsGrid}>
            {item.recipes.map((recipe) => (
              <AIRecipeCard
                key={recipe.id}
                recipe={recipe}
                onPress={() => handleRecipePress(recipe)}
              />
            ))}
          </View>
        )}
        {/* Grocery suggestion card */}
        {item.grocery && item.grocery.length > 0 && (() => {
          const isConfirmed = confirmedGroceryIds.has(item.id);
          return (
            <TouchableOpacity
              style={styles.groceryCard}
              activeOpacity={0.9}
              onPress={() => !isConfirmed && handleOpenGroceryReview(item.id, item.grocery!)}
              disabled={isConfirmed}
            >
              <View style={styles.groceryItemsGrid}>
                {/* Fixed 12 decorative emojis, 2 rows of 6 with staggered opacity */}
                {DECORATIVE_EMOJIS.map((emoji, idx) => (
                  <View key={idx} style={[styles.groceryItemChip, { opacity: DECORATIVE_OPACITIES[idx] }]}>
                    <Text style={styles.groceryItemEmoji}>{emoji}</Text>
                  </View>
                ))}
              </View>
              <View style={styles.groceryCardFooter}>
                <View style={styles.groceryCardFooterText}>
                  <Text style={styles.groceryCardTitle}>
                    {copy(`${item.grocery.length} item${item.grocery.length === 1 ? '' : 's'} to buy`, `需要购买 ${item.grocery.length} 种食材`)}
                  </Text>
                  <Text style={styles.groceryCardSubtitle}>{copy('Tap to review', '点击查看并确认')}</Text>
                </View>
                {isConfirmed ? (
                  <View style={styles.groceryConfirmBtn}>
                    {Platform.OS === 'ios' ? (
                      <SymbolView name="checkmark" size={18} tintColor="#FFF" weight="semibold" />
                    ) : (
                      <Text style={styles.groceryConfirmBtnText}>✓</Text>
                    )}
                  </View>
                ) : (
                  <TouchableOpacity
                    style={styles.groceryConfirmBtn}
                    onPress={() => handleGroceryConfirm(item.id, item.grocery!)}
                  >
                    <Text style={styles.groceryConfirmBtnText}>{copy('Confirm', '确认')}</Text>
                  </TouchableOpacity>
                )}
              </View>
            </TouchableOpacity>
          );
        })()}
      </View>
    );
  }, [handleRecipePress, handleOpenGroceryReview, handleGroceryConfirm, handleMarkdownLinkPress, keyboardHeight, confirmedGroceryIds, copy]);

  const headerTotalHeight = HEADER_HEIGHT + insets.top;
  const headerBlurHeight = headerTotalHeight + GRADIENT_EXTRA;

  const inputAreaBottomPadding =
    Platform.OS === 'ios' && keyboardHeight > 0 ? 12 : Math.max(insets.bottom, 12);
  const scrollExtraPadding = Platform.OS === 'ios' && keyboardHeight > 0 ? 0 : 20;

  // Bottom section height for chat padding (input box height + safe area)
  // Base: paddingTop(12) + input + marginBottom(8) + bottomRow(32) + paddingBottom(8) + inputArea paddingTop(8) + extra
  const clampedInputHeight = Math.min(Math.max(24, inputHeight), 100);
  const bottomOverlayEstimate = 12 + clampedInputHeight + 8 + 32 + 8 + 8 + inputAreaBottomPadding;
  const bottomOverlayHeight = bottomContentHeight || bottomOverlayEstimate;
  const bottomPadding = bottomOverlayHeight + scrollExtraPadding + keyboardHeight;

  return (
    <ImageDropZone
      style={[styles.container,desktop && {width:'100%',maxWidth:960,alignSelf:'center',backgroundColor:'#faf9f4'}]}
      onDropImages={handleDropImages}
      onDropError={handleDropImageError}
      overlay={
        <View style={{ flex: 1, backgroundColor: 'rgba(24,62,48,0.14)', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <View style={{ backgroundColor: '#fffdf5', borderRadius: 18, paddingHorizontal: 24, paddingVertical: 18, borderWidth: 2, borderStyle: 'dashed', borderColor: '#204938', maxWidth: '100%' }}>
            <Text style={{ color: '#183e30', fontWeight: '700', fontSize: 17, textAlign: 'center' }}>
              {copy('Drop the image to attach it', '松开即可添加图片')}
            </Text>
            <Text style={{ color: '#486352', fontSize: 13, marginTop: 4, textAlign: 'center' }}>
              {copy('Up to 4 photos per message', '每条消息最多 4 张照片')}
            </Text>
          </View>
        </View>
      }
    >
      {/* Chat Area - full screen with padding for header and bottom */}
      <View style={styles.chatArea}>
        {isEmptyState ? (
          <View style={[styles.emptyContainer, { paddingTop: headerTotalHeight, paddingBottom: bottomPadding }]}>
            <ScrollView contentContainerStyle={{paddingBottom:30}}>
            {desktop && <View style={{padding:36,gap:18}}>
              <Text style={desk.title}>{copy('Cook with what you have','用手边的食材做饭')}</Text>
              <Text style={desk.text}>{copy('Add up to four photos, or describe your ingredients and dietary needs.','最多添加四张照片，或描述你的食材和饮食偏好。')}</Text>
              <View style={desk.row}>
                <Action selected label={copy('Add fridge photo','添加冰箱照片')} onPress={handleCameraPress}/>
                <Action label={copy('Dinner in 20 min','20 分钟晚餐')} onPress={()=>setInputText(copy('Suggest a dinner in 20 minutes using ', '请用以下食材推荐一道20分钟晚餐：'))}/>
              </View>
              {hasImages && <View style={desk.row}>{selectedImages.map((src,index)=>
                <Image key={index} source={{uri:src}} style={{flex:1,height:Math.min(230,window.innerHeight*0.23),borderRadius:20}} resizeMode="contain"/>
              )}</View>}
            </View>}
            {DEV_MODE && ready === false && (
              <View style={{paddingHorizontal:desktop ? 36 : 18, gap:12}}>
                <Text style={desk.text}>{copy('Match an ingredient to sample recipes', '从示例食谱中匹配食材')}</Text>
                <View style={[desk.row,{flexWrap:'wrap'}]}>
                  {['chicken','lemon','tomato'].map((name,index) =>
                    <Action key={name} selected={ingredient === name}
                      label={copy(['Chicken','Lemon','Tomato'][index],['鸡肉','柠檬','番茄'][index])}
                      onPress={() => setIngredient(name)}/>
                  )}
                </View>
                {sampleRecipes.map(recipe => (
                  <TouchableOpacity accessibilityRole="button" key={recipe.id} style={desk.row}
                    onPress={() => navigation.navigate('RecipeDetail',{recipe})}>
                    <Image source={recipe.localImage} style={{width:64,height:50,borderRadius:10}}/>
                    <Text style={[desk.text,{flex:1}]}>{recipe.title} →</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
            </ScrollView>
          </View>
        ) : (
          <FlatList
            ref={flatListRef}
            data={invertedMessages}
            inverted
            keyExtractor={(item) => item.id}
            renderItem={renderMessage}
            contentContainerStyle={[
              styles.messagesList,
              {
                flexGrow: 1,
                justifyContent: 'flex-end',
                paddingTop: bottomPadding,
                paddingBottom: headerTotalHeight + Spacing.md
              }
            ]}
            showsVerticalScrollIndicator={false}
          />
        )}
      </View>

      {/* Mask behind soft keyboard (for transparent keyboards) */}
      {Platform.OS === 'ios' ? (
        <View
          pointerEvents="none"
          style={[styles.keyboardMask, { height: keyboardHeight }]}
        />
      ) : null}

      {/* Bottom Section - positioned at bottom with progressive blur */}
      <KeyboardAvoidingView
        style={styles.bottomSection}
        behavior={Platform.OS === 'ios' ? 'position' : undefined}
        keyboardVerticalOffset={0}
        pointerEvents="box-none"
      >
          {/* Progressive blur background - extends upward */}
          <View style={styles.bottomBlurWrapper} pointerEvents="none">
             {Platform.OS === 'web' ? <View style={[StyleSheet.absoluteFill,{backgroundColor:'#faf9f4'}]} /> : <MaskedView
              maskElement={
                <LinearGradient
                  locations={bottomMaskLocations}
                  colors={bottomMaskColors}
                  style={StyleSheet.absoluteFill}
                />
              }
              style={StyleSheet.absoluteFill}
            >
              <LinearGradient
                colors={
                  Platform.OS === 'ios'
                    ? ['rgba(242,242,247,0.2)', 'rgba(242,242,247,1)']
                    : ['rgba(242,242,247,0.85)', 'rgba(242,242,247,0.98)']
                }
                style={StyleSheet.absoluteFill}
              />
              <BlurView
                intensity={Platform.OS === 'ios' ? 40 : 80}
                tint={Platform.OS === 'ios' ? 'systemChromeMaterialLight' : 'light'}
                style={StyleSheet.absoluteFill}
              />
            </MaskedView>}
          </View>

          {/* Content */}
          <View style={styles.bottomContent} onLayout={handleBottomContentLayout}>
            {/* Input Box */}
            <View style={[styles.inputArea, { paddingBottom: inputAreaBottomPadding }]}>
              {!!limited && <View style={{padding:12,gap:6}}>
                <Text accessibilityLiveRegion="polite">{limited === 'site' ? copy("Today's site-wide AI allowance is used up.", "今天全站的 AI 额度已用完。") : limited === 'recipe' ? copy("You've reached the recipe and photo limit. Try a short cooking question.", "食谱和照片额度已用完，仍可尝试简短提问。") : copy("You've reached the quick question limit. Recipe requests have a separate allowance.", "简短提问额度已用完，生成食谱有单独额度。")}{copy(" Resets at 00:00 UTC.", " UTC 零点重置。")}</Text>
                {contact ? <TouchableOpacity accessibilityRole="link" onPress={()=>Linking.openURL('mailto:'+contact+'?subject='+encodeURIComponent('Tavöla demo — extra AI requests')+'&body='+encodeURIComponent('Hi Karson, could you increase the AI demo allowance for Tavöla? Thank you!'))}>
                  <Text style={{color:'#135944',fontWeight:'600'}}>{copy('Email Karson for more requests','发邮件给 Karson 申请更多额度')} · {contact}</Text>
                </TouchableOpacity> : <Text>{copy('Email Karson via his portfolio to request more usage.','请通过作品集里的邮箱联系 Karson 增加额度。')}</Text>}
              </View>}
              {!limited && ready===false && <Text style={{color:'#81532a',padding:10}}>{copy('Live AI is unavailable. Explore sample recipes or preview a photo.', 'AI 暂不可用，可体验示例食谱或预览照片。')}</Text>}
              {attachError ? (
                <Text accessibilityLiveRegion="polite" style={{ color: '#b42318', paddingHorizontal: 12, paddingTop: 8, fontSize: 13 }}>
                  {attachError}
                </Text>
              ) : null}
              <View style={[styles.inputContainer, inputFocused && styles.inputContainerFocused]}>
                {/* Attached media row - recipe card and photos side by side */}
                {(hasRecipe || hasImages) && (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.attachedMediaRow}
                  >
                    {/* Recipe Card */}
                    {hasRecipe && attachedRecipe && (
                      <TouchableOpacity
                        style={styles.attachedRecipeCard}
                        onLongPress={() => setAttachedRecipe(null)}
                        onPress={Platform.OS === 'web' ? () => setAttachedRecipe(null) : undefined}
                        accessibilityRole="button"
                        accessibilityLabel={copy('Remove attached recipe', '移除已附加的食谱')}
                        activeOpacity={0.9}
                      >
                        <Image
                          source={attachedRecipe.localImage || { uri: attachedRecipe.image }}
                          style={styles.attachedRecipeCardImage}
                        />
                        <Text style={styles.attachedRecipeCardTitle} numberOfLines={2}>{attachedRecipe.title}</Text>
                        {Platform.OS === 'web' && (
                          <Text style={{ position: 'absolute', top: 2, right: 2, color: 'white', backgroundColor: '#183e30', paddingHorizontal: 5, borderRadius: 12 }}>×</Text>
                        )}
                      </TouchableOpacity>
                    )}
                    {/* Selected Images */}
                    {selectedImages.map((uri, i) => (
                      <TouchableOpacity
                        key={i}
                        style={styles.selectedImageBox}
                        accessibilityLabel={copy('Remove photo', '移除照片')}
                        accessibilityRole="button"
                        onPress={Platform.OS==='web'?()=>handleRemoveImage(uri):undefined}
                        onLongPress={() => handleRemoveImage(uri)}
                        activeOpacity={0.9}
                      >
                        <Image source={{ uri }} style={styles.selectedImg} />
                        {Platform.OS === 'web' && <Text style={{position:'absolute',top:2,right:2,color:'white',backgroundColor:'#183e30',paddingHorizontal:5,borderRadius:12}}>×</Text>}
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                )}

                {/* Text Input - full width on top */}
                <TextInput
                  ref={inputRef}
                  style={[styles.input, Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null]}
                  placeholder={desktop ? copy('What would you like to cook?', '今天想吃什么？') : t('ai.placeholder')}
                  placeholderTextColor="#9BA79D"
                  value={inputText}
                  onChangeText={setInputText}
                  multiline
                  textAlignVertical="top"
                  onFocus={() => setInputFocused(true)}
                  onBlur={() => setInputFocused(false)}
                  onKeyPress={(event: any) => {
                    const native = event?.nativeEvent || {};
                    if (Platform.OS === 'web' && native.key === 'Enter' && !native.shiftKey && !native.isComposing) {
                      event.preventDefault?.();
                      if (hasContent && ready !== false) {
                        void handleSend();
                      }
                    }
                  }}
                  onContentSizeChange={(e) => {
                    setInputHeight(e.nativeEvent.contentSize.height);
                  }}
                />

                {/* Bottom row: camera left, send right */}
                <View style={styles.inputBottomRow}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                    <TouchableOpacity
                      style={styles.addMediaBtn}
                      onPress={handleCameraPress}
                      activeOpacity={0.6}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      accessibilityRole="button"
                      accessibilityLabel={copy('Add photo — click to choose a file or drag an image here', '添加照片——点击选择文件，或直接把图片拖到这里')}
                    >
                      {Platform.OS === 'ios' ? (
                        <SymbolView
                          name="camera"
                          size={20}
                          tintColor="#5D7263"
                          weight="medium"
                        />
                      ) : (
                        <Camera size={19} color="#5D7263" weight="fill" />
                      )}
                    </TouchableOpacity>
                    {desktop && (
                      <Text style={{ fontSize: 11, color: '#95A297', flexShrink: 1 }} numberOfLines={1}>
                        {copy('Enter to send · Shift+Enter for a new line', '回车发送 · Shift+回车换行')}
                      </Text>
                    )}
                  </View>

                  <TouchableOpacity
                    style={[styles.sendBtn, (!hasContent || ready===false) && styles.sendBtnDisabled]}
                    onPress={handleSend}
                    activeOpacity={0.7}
                    disabled={!hasContent || ready===false}
                    hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    accessibilityRole="button"
                    accessibilityLabel={copy('Send message', '发送消息')}
                    accessibilityState={{ disabled: !hasContent || ready === false }}
                  >
                    {Platform.OS === 'ios' ? (
                      <SymbolView name="arrow.up" size={16} tintColor={hasContent ? "#FFF" : "#9EADA1"} weight="semibold" />
                    ) : (
                      <PaperPlaneTilt size={16} color={hasContent ? "#FFF" : "#9EADA1"} weight="fill" />
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </View>
      </KeyboardAvoidingView>

      {/* Header overlay with progressive blur */}
      <View style={[styles.headerWrapper, { height: headerTotalHeight }]}>
        <View style={[styles.headerBlurWrapper, { height: headerBlurHeight }]}>
           {Platform.OS === 'web' ? <View style={[StyleSheet.absoluteFill,{backgroundColor:'#faf9f4'}]} /> : <MaskedView
            maskElement={
              <LinearGradient
                locations={headerMaskLocations}
                colors={headerMaskColors}
                style={StyleSheet.absoluteFill}
              />
            }
            style={StyleSheet.absoluteFill}
          >
            <LinearGradient
              colors={['rgba(242,242,247,1)', 'rgba(242,242,247,0.2)']}
              style={StyleSheet.absoluteFill}
            />
            <BlurView
              intensity={Platform.OS === 'ios' ? 40 : 80}
              tint={Platform.OS === 'ios' ? 'systemChromeMaterialLight' : 'light'}
              style={StyleSheet.absoluteFill}
            />
          </MaskedView>}
        </View>
        <View style={[styles.header, { marginTop: insets.top, height: HEADER_HEIGHT }]}>
          <TouchableOpacity
            onPress={handleClose}
            style={styles.closeButton}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            accessibilityRole="button"
            accessibilityLabel={t('close')}
          >
            {Platform.OS === 'ios' ? (
              <SymbolView name="xmark" size={17} tintColor={Colors.text} weight="medium" />
            ) : (
              <X size={17} color={Colors.text} weight="bold" />
            )}
          </TouchableOpacity>
          <Text style={styles.headerTitle}>{t('ai.modalTitle')}</Text>
          <View style={styles.headerSpacer} />
        </View>
      </View>

      {/* Grocery Review Bottom Sheet */}
      <GroceryReviewBottomSheet
        isVisible={groceryReviewVisible}
        items={groceryReviewItems}
        onClose={handleCloseGroceryReview}
        onConfirm={handleConfirmFromReview}
        onRemoveItem={handleRemoveGroceryReviewItem}
      />
    </ImageDropZone>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  headerWrapper: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
    overflow: 'visible',
  },
  headerBlurWrapper: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
    zIndex: 2,
  },
  closeButton: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    flex: 1,
    fontSize: 17,
    fontWeight: '600',
    color: Colors.text,
    letterSpacing: -0.3,
    textAlign: 'center',
  },
  headerSpacer: {
    width: 32,
  },
  keyboardView: {
    flex: 1,
  },
  chatArea: {
    flex: 1,
  },
  emptyContainer: {
    flex: 1,
  },
  messagesList: {
    paddingHorizontal: Spacing.md,
    paddingBottom: GRADIENT_EXTRA + Spacing.md,
  },
  messageRow: {
    marginBottom: 12,
    alignItems: 'flex-start',
  },
  messageRowBottomTight: {
    marginBottom: 6,
  },
  messageRowUser: {
    alignItems: 'flex-end',
  },
  // Message media container - images and recipe card stacked horizontally
  messageMediaContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6,
  },
  messageMediaImage: {
    width: 80,
    height: 80,
    borderRadius: 12,
  },
  // In-message recipe card - horizontal mini card (image left, title right)
  messageRecipeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 6,
    height: 52,
    marginBottom: 6,
  },
  messageRecipeCardImage: {
    width: 40,
    height: 40,
    borderRadius: 6,
  },
  messageRecipeCardTitle: {
    fontSize: 11,
    fontWeight: '500',
    color: Colors.text,
    marginLeft: 8,
    marginRight: 6,
    lineHeight: 14,
  },
  messageBubble: {
    maxWidth: SCREEN_WIDTH * 0.75,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 22,
  },
  userBubble: {
    backgroundColor: Colors.text,
    borderBottomRightRadius: 8,
  },
  aiBubble: {
    backgroundColor: Colors.surface,
    borderBottomLeftRadius: 8,
  },
  messageText: {
    fontSize: 16,
    lineHeight: 22,
    color: Colors.text,
  },
  aiMarkdownContainer: {
    maxWidth: SCREEN_WIDTH * 0.9,
  },
  userText: {
    color: '#FFF',
  },
  thinkingBubble: {
    backgroundColor: Colors.surface,
    paddingHorizontal: 18,
    paddingVertical: 16,
    borderRadius: 22,
    borderBottomLeftRadius: 8,
  },
  thinkingDots: {
    flexDirection: 'row',
    gap: 5,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#A0A0A5',
  },
  bottomSection: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 5,
  },
  bottomBlurWrapper: {
    position: 'absolute',
    top: -GRADIENT_EXTRA,
    left: 0,
    right: 0,
    bottom: 0,
  },
  bottomContent: {
    position: 'relative',
    zIndex: 1,
  },
  keyboardMask: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#F2F2F7',
    zIndex: 4,
  },
  // Attached media row - recipe card and photos side by side
  attachedMediaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingBottom: 8,
  },
  // Attached recipe card - horizontal mini card (image left, title right)
  attachedRecipeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F2F2',
    borderRadius: 10,
    padding: 6,
    height: 52,
  },
  attachedRecipeCardImage: {
    width: 40,
    height: 40,
    borderRadius: 6,
  },
  attachedRecipeCardTitle: {
    fontSize: 11,
    fontWeight: '500',
    color: Colors.text,
    marginLeft: 8,
    marginRight: 6,
    lineHeight: 14,
  },
  selectedImagesRow: {
    paddingHorizontal: Spacing.md,
    paddingBottom: 10,
    gap: 10,
  },
  selectedImagesRowInner: {
    paddingBottom: 8,
    gap: 8,
  },
  selectedImageBox: {
    position: 'relative',
    borderRadius: 12,
    overflow: 'hidden',
  },
  selectedImg: {
    width: 52,
    height: 52,
  },
  removeBtn: {
    position: 'absolute',
    top: -4,
    right: -4,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: Colors.background,
  },
  inputArea: {
    paddingHorizontal: Spacing.md,
    paddingTop: 8,
  },
  inputContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: '#E2E7DA',
    paddingTop: 14,
    paddingBottom: 10,
    paddingHorizontal: 14,
    shadowColor: '#183E30',
    shadowOpacity: 0.06,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  inputContainerFocused: {
    borderColor: '#204938',
    shadowOpacity: 0.1,
  },
  input: {
    fontSize: 15,
    color: '#183E30',
    paddingHorizontal: 2,
    paddingTop: 0,
    paddingBottom: 0,
    marginBottom: 8,
    minHeight: 24,
    maxHeight: 100,
    lineHeight: 22,
    backgroundColor: 'transparent',
  },
  inputBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  addMediaBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F3F6F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#204938',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: {
    backgroundColor: '#EEF1E7',
  },
  // Recipe card styles
  recipeCardsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: 12,
    gap: 12,
  },
  recipeCard: {
    width: RECIPE_CARD_WIDTH,
    height: RECIPE_CARD_HEIGHT,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: Colors.surface,
  },
  recipeCardImage: {
    width: '100%',
    height: '100%',
    position: 'absolute',
  },
  recipeCardPlaceholder: {
    width: '100%',
    height: '100%',
    position: 'absolute',
    backgroundColor: '#38483d',
    alignItems: 'center',
    justifyContent: 'center',
  },
  recipeCardPlaceholderText: {
    fontSize: 12, color: '#fff4dc', letterSpacing: 1,
  },
  recipeCardGradient: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: '60%',
  },
  recipeCardContent: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: 12,
  },
  recipeCardTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFF',
    marginBottom: 6,
    lineHeight: 18,
  },
  recipeCardMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  difficultyContainer: {
    flexDirection: 'row',
    gap: 3,
  },
  difficultyCapsule: {
    width: 3,
    height: 8,
    borderRadius: 1.5,
    backgroundColor: 'rgba(255,255,255,0.3)',
  },
  difficultyCapsuleActive: {
    backgroundColor: 'rgba(255,255,255,0.9)',
  },
  recipeCardTime: {
    fontSize: 12,
    fontWeight: '500',
    color: 'rgba(255,255,255,0.9)',
  },
  recipeCardBorder: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.15)',
  },
  // Grocery card styles
  groceryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingTop: 16,
    paddingBottom: 14,
    marginTop: 12,
    width: '100%',
  },
  groceryItemsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 16,
  },
  groceryItemChip: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#F2F2F7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  groceryItemEmoji: {
    fontSize: 24,
  },
  groceryCardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
  },
  groceryCardTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: Colors.text,
  },
  groceryCardSubtitle: {
    fontSize: 14,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  groceryConfirmBtn: {
    backgroundColor: Colors.text,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 24,
    minWidth: 100,
    alignItems: 'center',
    justifyContent: 'center',
  },
  groceryConfirmBtnText: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '600',
  },
  groceryConfirmedBadge: {
    backgroundColor: '#E8F5E9',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 20,
  },
  groceryConfirmedText: {
    color: '#4CAF50',
    fontSize: 14,
    fontWeight: '600',
  },
  groceryCheckmarkText: {
    color: '#4CAF50',
    fontSize: 20,
    fontWeight: '700',
  },
  groceryCardFooterText: {
    flex: 1,
  },
});

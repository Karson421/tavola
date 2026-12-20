export type GroceryCategoryKey =
  | 'produce'
  | 'meatSeafood'
  | 'dairyEggs'
  | 'bakeryGrains'
  | 'pantrySpices'
  | 'frozen'
  | 'drinks'
  | 'other';

export const GROCERY_CATEGORY_ORDER: GroceryCategoryKey[] = [
  'produce',
  'meatSeafood',
  'dairyEggs',
  'bakeryGrains',
  'pantrySpices',
  'frozen',
  'drinks',
  'other',
];

const CATEGORY_LABELS: Record<GroceryCategoryKey, { en: string; zh: string }> = {
  produce: { en: 'Produce', zh: '蔬果' },
  meatSeafood: { en: 'Meat & Seafood', zh: '肉类与海鲜' },
  dairyEggs: { en: 'Dairy & Eggs', zh: '乳制品与蛋' },
  bakeryGrains: { en: 'Bakery & Grains', zh: '烘焙与主食' },
  pantrySpices: { en: 'Pantry & Spices', zh: '干货与调味' },
  frozen: { en: 'Frozen', zh: '冷冻食品' },
  drinks: { en: 'Drinks', zh: '饮品' },
  other: { en: 'Other', zh: '其他' },
};

const KEYWORDS: Record<Exclude<GroceryCategoryKey, 'other'>, string[]> = {
  produce: [
    'apple', 'banana', 'orange', 'lemon', 'lime', 'berry', 'strawberry', 'blueberry', 'raspberry',
    'grape', 'peach', 'pear', 'mango', 'pineapple', 'melon', 'avocado', 'tomato', 'potato', 'onion',
    'garlic', 'carrot', 'celery', 'broccoli', 'cauliflower', 'cabbage', 'lettuce', 'spinach', 'kale',
    'mushroom', 'pepper', 'cucumber', 'zucchini', 'eggplant', 'corn', 'pea', 'bean', 'ginger',
    'herb', 'basil', 'parsley', 'cilantro', 'mint', 'rosemary', 'thyme', 'scallion', 'shallot',
    'leek', 'beet', 'radish', 'squash', 'pumpkin', 'sweet potato', 'chili', 'jalapeno', 'salad',
    'fruit', 'vegetable', '莓', '苹果', '香蕉', '柠檬', '番茄', '西红柿', '土豆', '洋葱', '大蒜',
    '胡萝卜', '芹菜', '西兰花', '白菜', '生菜', '菠菜', '蘑菇', '青椒', '黄瓜', '茄子', '玉米',
    '姜', '葱', '香菜', '水果', '蔬菜',
  ],
  meatSeafood: [
    'chicken', 'beef', 'pork', 'lamb', 'turkey', 'bacon', 'ham', 'sausage', 'steak', 'meat',
    'fish', 'salmon', 'tuna', 'shrimp', 'prawn', 'crab', 'lobster', 'clam', 'mussel', 'oyster',
    'scallop', 'anchovy', 'sardine', 'cod', 'mince', '肉', '鸡', '牛', '猪', '羊', '鱼', '虾',
    '蟹', '培根', '香肠', '海鲜',
  ],
  dairyEggs: [
    'milk', 'butter', 'cheese', 'cream', 'yogurt', 'yoghurt', 'egg', 'margarine', 'mozzarella',
    'parmesan', 'cheddar', 'ricotta', 'feta', 'buttermilk', 'kefir', '奶', '牛奶', '黄油', '奶酪',
    '芝士', '奶油', '酸奶', '蛋',
  ],
  bakeryGrains: [
    'bread', 'flour', 'rice', 'pasta', 'noodle', 'spaghetti', 'macaroni', 'tortilla', 'bun',
    'roll', 'bagel', 'croissant', 'cake', 'pastry', 'oat', 'cereal', 'quinoa', 'couscous', 'barley',
    'cracker', 'breadcrumb', 'pita', 'dough', '面', '面包', '米', '面粉', '吐司', '意面', '燕麦',
  ],
  pantrySpices: [
    'salt', 'pepper', 'sugar', 'oil', 'olive oil', 'vinegar', 'sauce', 'soy', 'honey', 'syrup',
    'spice', 'cumin', 'paprika', 'cinnamon', 'oregano', 'curry', 'mustard', 'mayonnaise', 'ketchup',
    'stock', 'broth', 'can', 'bean', 'lentil', 'chickpea', 'nut', 'almond', 'walnut', 'pecan',
    'peanut', 'seed', 'sesame', 'cocoa', 'chocolate', 'vanilla', 'baking', 'yeast', 'cornstarch',
    'powder', 'paste', 'salsa', 'jam', 'pickle', 'olive', 'coconut', '糖', '盐', '胡椒', '油',
    '醋', '酱油', '蜂蜜', '香料', '咖喱', '芥末', '蛋黄酱', '番茄酱', '高汤', '豆', '坚果',
    '芝麻', '可可', '巧克力', '香草', '发酵粉', '淀粉', '酱',
  ],
  frozen: ['frozen', 'ice cream', 'ice', '冷冻', '冰淇淋'],
  drinks: [
    'water', 'juice', 'soda', 'coffee', 'tea', 'wine', 'beer', 'drink', 'milk tea', 'lemonade',
    'smoothie', 'cola', 'sparkling', 'water', '水', '果汁', '汽水', '咖啡', '茶', '酒', '饮料',
  ],
};

// Match English words and common plurals, but allow Chinese compounds without spaces.
function keywordPattern(word: string): string {
  if (!/^[a-z ]+$/.test(word)) return word;
  const forms = word.endsWith('y')
    ? word.slice(0, -1) + '(?:y|ies|ys)'
    : word + '(?:es|s)?';
  return '\\b' + forms + '\\b';
}

const rules = (['frozen', 'drinks', 'produce', 'meatSeafood', 'dairyEggs', 'bakeryGrains', 'pantrySpices'] as const)
  .map((key) => ({ key, pattern: new RegExp(KEYWORDS[key].map(keywordPattern).join('|')) }));

export function getIngredientCategory(name: string): GroceryCategoryKey {
  const normalized = name.toLowerCase().trim().replace(/\s+/g, ' ');
  for (const { key, pattern } of rules) {
    if (key === 'produce') {
      if (/\b(black pepper|tomato paste|tomato sauce|garlic powder|onion powder|coconut milk|soy milk|almond milk)\b|番茄酱|土豆淀粉/.test(normalized)) return 'pantrySpices';
      if (/牛奶|羊奶|鸡蛋|鸭蛋|鹌鹑蛋/.test(normalized)) return 'dairyEggs';
    }
    if (pattern.test(normalized)) return key;
  }
  return 'other';
}

export function getGroceryCategoryLabel(category: GroceryCategoryKey, language: string): string {
  const labels = CATEGORY_LABELS[category];
  return language.toLowerCase().startsWith('zh') ? labels.zh : labels.en;
}

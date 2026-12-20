// 规范化食材名称（用于合并匹配）
// 这个函数与 ingredientStandardizer 中的 normalizeKey 逻辑相同
export function normalizeIngredientKey(name: string): string {
  let cleaned = name.toLowerCase().trim();

  // 移除括号内容
  cleaned = cleaned.replace(/\([^)]*\)/g, '');

  // 移除常见前缀
  cleaned = cleaned.replace(
    /^(additional|extra|optional|more|less|some|any|a\s+|an\s+)\s+/i,
    ''
  );

  // 移除 "for ..." 后缀
  cleaned = cleaned.replace(/\s+for\s+.*$/i, '');

  // 移除逗号后的描述
  cleaned = cleaned.replace(
    /,\s*(diced|chopped|sliced|melted|drained|mashed|boneless|skinless|ground|finely|thinly|thickly|crushed|shredded|grated|cooked|raw|fresh|frozen|canned|peeled|seeded|cored|trimmed|cleaned|washed|whole|halved|quartered|cubed|julienned|matchstick|optional|for garnish|to taste|as needed|pieces?|chunks?|slices?|diced|minced|beaten|separated|softened|chilled|warmed|condensed|nonfat|double|single|top|bottom|cut\s+into|1-.*).*$/i,
    ''
  );

  // 移除末尾标点
  cleaned = cleaned.replace(/[.,;:!?]+$/, '');

  // 规范化空格
  cleaned = cleaned.replace(/\s+/g, ' ');

  // 简单复数处理
  if (cleaned.endsWith('ies') && cleaned.length > 3) {
    cleaned = cleaned.slice(0, -3) + 'y';
  } else if (
    cleaned.endsWith('es') &&
    cleaned.length > 3 &&
    !cleaned.endsWith('ses') &&
    !cleaned.endsWith('xes') &&
    !cleaned.endsWith('zes')
  ) {
    cleaned = cleaned.slice(0, -2);
  } else if (
    cleaned.endsWith('s') &&
    !cleaned.endsWith('ss') &&
    cleaned.length > 1
  ) {
    const uncountableNouns = [
      'rice',
      'cheese',
      'fish',
      'bread',
      'water',
      'milk',
      'sugar',
      'salt',
      'flour',
      'butter',
      'oil',
      'vinegar',
      'honey',
      'yogurt',
      'meat',
      'chicken',
      'beef',
      'pork',
      'lamb',
      'turkey',
    ];
    if (!uncountableNouns.includes(cleaned)) {
      cleaned = cleaned.slice(0, -1);
    }
  }

  return cleaned.trim();
}

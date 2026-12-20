import assert from 'node:assert/strict';
import test from 'node:test';
import { getIngredientCategory } from '../src/utils/ingredientCategory.ts';

for (const [category, names] of Object.entries({
  bakeryGrains: ['rice', 'Brown Rice', 'noodles'],
  meatSeafood: ['steak', 'butter chicken', 'salmon'],
  dairyEggs: ['牛奶', '鸡蛋', 'eggs', 'cheese'],
  drinks: ['orange juice', 'tea'],
  frozen: ['frozen peas', 'ice cream', '冷冻鸡肉'],
  produce: ['peas', 'blueberries', 'tomatoes', '青椒'],
  pantrySpices: ['番茄酱', 'black pepper', 'coconut milk'],
  other: ['', 'xyz'],
})) {
  for (const name of names) test(name || 'empty', () => assert.equal(getIngredientCategory(name), category));
}

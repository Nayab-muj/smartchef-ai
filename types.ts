export type SupportedLanguage =
  | 'auto'
  | 'English'
  | 'Hindi'
  | 'Hinglish'
  | 'Kannada'
  | 'Marathi'
  | 'Urdu';

export type RecipeDifficulty = 'Easy' | 'Medium' | 'Hard';

export const RECIPE_CATEGORIES = [
  'Breakfast',
  'Main Course',
  'Chicken',
  'Biryani & Rice',
  'Curry',
  'Snacks',
  'Dessert',
  'Beverages',
  'Bread & Sides',
  'Other',
] as const;

export interface RecipeIngredient {
  name: string;
  quantity: string;
  unit?: string;
}

export interface AdminRecipe {
  id: string;
  name: string;
  category: string;
  ingredients: RecipeIngredient[];
  prepTimeMinutes: number;
  cookTimeMinutes: number;
  servings: number;
  instructions: string[];
  difficulty: RecipeDifficulty;
  imageUrl?: string;
  notes?: string;
  aliases?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: 'guest' | 'user' | 'admin';
  isGuest: boolean;
  language: SupportedLanguage;
  createdAt: string;
}

export interface Conversation {
  id: string;
  userId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  lastMessagePreview?: string;
}

export interface MatchedRecipeRef {
  id: string;
  name: string;
  category: string;
  imageUrl?: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  matchedRecipes?: MatchedRecipeRef[];
  createdAt: string;
  isError?: boolean;
}

export interface AdminAuthStatus {
  configured: boolean;
  viaEnv: boolean;
  isAdmin: boolean;
}

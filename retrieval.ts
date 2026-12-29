import type { AdminRecipe, ChatMessage } from '../shared/types.js';

// Common cross-language & spelling synonyms strictly for MATCHING user queries
// against admin-stored recipes (NEVER used to invent recipe content).
const TERM_SYNONYMS: Record<string, string[]> = {
  biryani: ['biriyani', 'briyani', 'bryani', 'biriani', 'बिरयानी', 'बिरयानि', 'ಬಿರಿಯಾನಿ', 'بریانی'],
  pulao: ['pulav', 'pulaav', 'pilaf', 'पुलाव', 'ಪಲಾವ್', 'پلاؤ'],
  rice: ['chawal', 'chaawal', 'bhat', 'anna', 'चावल', 'भात', 'ಅನ್ನ', 'چاول'],
  potato: ['aloo', 'alu', 'batata', 'आलू', 'बटाटा', 'ಆಲೂಗಡ್ಡೆ', 'آلو'],
  onion: ['pyaz', 'pyaaz', 'kanda', 'eerulli', 'प्याज', 'प्याज़', 'कांदा', 'ಈರುಳ್ಳಿ', 'پیاز'],
  tomato: ['tamatar', 'टमाटर', 'ಟೊಮೇಟೊ', 'ٹماٹر'],
  lentil: ['dal', 'daal', 'dhal', 'दाल', 'डाळ', 'ಬೇಳೆ', 'دال'],
  tea: ['chai', 'chaha', 'चाय', 'चहा', 'ಚಹಾ', 'چائے'],
  paneer: ['panner', 'panir', 'पनीर', 'ಪನೀರ್', 'پنیر'],
  chicken: ['murgh', 'murgi', 'चिकन', 'मुर्गी', 'ಚಿಕನ್', 'چکن'],
  egg: ['anda', 'ande', 'eggs', 'अंडा', 'अंडे', 'ಮೊಟ್ಟೆ', 'انڈا'],
  milk: ['doodh', 'dudh', 'दूध', 'ಹಾಲು', 'دودھ'],
  sugar: ['cheeni', 'chini', 'sakhar', 'चीनी', 'साखर', 'ಸಕ್ಕರೆ', 'چینی'],
  salt: ['namak', 'uppu', 'नमक', 'मीठ', 'ಉಪ್ಪು', 'نمک'],
  ginger: ['adrak', 'aale', 'अदरक', 'आले', 'ಶುಂಠಿ', 'ادرک'],
  garlic: ['lehsun', 'lahsun', 'lasun', 'लहसुन', 'लसूण', 'ಬೆಳ್ಳುಳ್ಳಿ', 'لہسن'],
  turmeric: ['haldi', 'arishina', 'हल्दी', 'हळद', 'ಅರಿಶಿನ', 'ہلدی'],
  chili: ['mirch', 'mirchi', 'chilli', 'मिर्च', 'मिरची', 'ಮೆಣಸಿನಕಾಯಿ', 'مرچ'],
  cumin: ['jeera', 'jira', 'जीरा', 'जिरे', 'ಜೀರಿಗೆ', 'زیرہ'],
  coriander: ['dhaniya', 'kothimbir', 'cilantro', 'धनिया', 'कोथिंबीर', 'ಕೊತ್ತಂಬರಿ', 'دھنیا'],
  ghee: ['tupp', 'tuppa', 'घी', 'तूप', 'ತುಪ್ಪ', 'گھی'],
  butter: ['makkhan', 'makhan', 'मक्खन', 'लोणी', 'ಬೆಣ್ಣೆ', 'مکھن'],
  dessert: ['sweet', 'sweets', 'mithai', 'meetha', 'मिठाई', 'मीठा', 'ಸಿಹಿ', 'میٹھا'],
  breakfast: ['nashta', 'nasta', 'tiffin', 'नाश्ता', 'न्याहारी', 'ತಿಂಡಿ', 'ناشتہ'],
  snack: ['snacks', 'chaat', 'नाश्ता', 'स्नॅक्स'],
  curry: ['sabzi', 'sabji', 'gravy', 'salan', 'सब्जी', 'भाजी', 'ಸಾರು', 'سالن'],
  kheer: ['payasam', 'payasa', 'खीर', 'ಪಾಯಸ', 'کھیر'],
  poha: ['pohe', 'avalakki', 'पोहा', 'पोहे', 'ಅವಲಕ್ಕಿ'],
  dosa: ['dosai', 'dose', 'डोसा', 'ದೋಸೆ'],
  idli: ['idly', 'इडली', 'ಇಡ್ಲಿ'],
  roti: ['chapati', 'chapathi', 'phulka', 'रोटी', 'चपाती', 'ಚಪಾತಿ', 'روٹی'],
  paratha: ['parantha', 'parotta', 'पराठा', 'ಪರಾಠ'],
  gulab: ['गुलाब', 'ಗುಲಾಬ್', 'گلاب'],
  jamun: ['जामुन', 'ಜಾಮೂನ್', 'جامن'],
  vegetable: ['veg', 'veggie', 'veggies', 'sabzi', 'sabji', 'सब्जी', 'भाजी', 'ತರಕಾರಿ', 'سبزی'],
  masala: ['मसाला', 'ಮಸಾಲ', 'مصالحہ'],
  halwa: ['halva', 'हलवा', 'हळवा', 'ಹಲ್ವಾ', 'حلوہ'],
  khichdi: ['khichadi', 'खिचड़ी', 'ಖಿಚಡಿ', 'کھچڑی'],
  samosa: ['समोसा', 'ಸಮೋಸಾ', 'سموسہ'],
  chutney: ['chatni', 'चटनी', 'ಚಟ್ನಿ', 'چٹنی'],
  sambar: ['sambhar', 'सांभर', 'ಸಾಂಬಾರ್'],
  water: ['pani', 'paani', 'पानी', 'पाणी', 'ನೀರು', 'پانی'],
  oil: ['tel', 'तेल', 'ಎಣ್ಣೆ', 'تیل'],
};

const REVERSE_SYNONYM = new Map<string, string>();
for (const [canon, variants] of Object.entries(TERM_SYNONYMS)) {
  REVERSE_SYNONYM.set(canon, canon);
  for (const v of variants) {
    REVERSE_SYNONYM.set(v.toLowerCase(), canon);
  }
}

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'do', 'does', 'did',
  'can', 'could', 'would', 'should', 'will', 'please', 'tell', 'me', 'give',
  'show', 'list', 'all', 'what', 'which', 'how', 'much', 'many', 'need',
  'required', 'know', 'make', 'cook', 'prepare', 'recipe', 'recipes', 'for',
  'of', 'in', 'on', 'to', 'from', 'with', 'about', 'and', 'or', 'my', 'your',
  'you', 'have', 'any', 'some', 'that', 'this', 'again', 'stored', 'database',
  'step', 'steps', 'first', 'second', 'third', 'fourth', 'fifth', 'next',
  'explain', 'ingredients', 'ingredient', 'instructions', 'instruction',
  'method', 'time', 'serving', 'servings', 'notes', 'difficulty',
  'hai', 'hain', 'ka', 'ki', 'ke', 'ko', 'se', 'me', 'mein', 'kya', 'kaise',
  'banao', 'banaye', 'batao', 'bataiye', 'chahiye', 'kitna', 'kitni', 'dikhao',
  'mujhe', 'humko', 'aap', 'tum', 'ye', 'yeh', 'woh', 'wo', 'aur', 'par',
  'wala', 'wali', 'wale', 'sakte', 'karta', 'hota', 'tha',
]);

function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[.,!?;:"'()\[\]{}\/\\\-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function canonicalizeToken(token: string): string {
  const mapped = REVERSE_SYNONYM.get(token);
  if (mapped) return mapped;
  // Simple plural fold for ASCII tokens
  if (/^[a-z]{4,}s$/.test(token) && !token.endsWith('ss')) {
    const singular = token.slice(0, -1);
    const mappedSing = REVERSE_SYNONYM.get(singular);
    return mappedSing || singular;
  }
  return token;
}

function tokenize(raw: string, keepStopWords = false): string[] {
  const norm = normalizeText(raw);
  if (!norm) return [];
  const rawTokens = norm.split(' ').filter((t) => t.length >= 2);
  const out: string[] = [];
  for (const t of rawTokens) {
    if (!keepStopWords && STOP_WORDS.has(t)) continue;
    out.push(canonicalizeToken(t));
  }
  return out;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  if (Math.abs(a.length - b.length) > 2) return 3;
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[b.length];
}

function tokenMatches(qTok: string, targetTok: string): boolean {
  if (qTok === targetTok) return true;
  if (qTok.length >= 4 && targetTok.length >= 4) {
    if (targetTok.includes(qTok) || qTok.includes(targetTok)) return true;
    const dist = levenshtein(qTok, targetTok);
    if (qTok.length <= 5 && dist <= 1) return true;
    if (qTok.length >= 6 && dist <= 2) return true;
  }
  return false;
}

export interface RetrievalResult {
  intent: 'greeting' | 'catalog' | 'matched' | 'followup' | 'none';
  matchedRecipes: AdminRecipe[];
  isAmbiguous: boolean;
}

export function getActiveIndividualRecipes(recipes: AdminRecipe[]): AdminRecipe[] {
  const seen = new Set<string>();
  const active: AdminRecipe[] = [];
  for (const r of recipes) {
    const cleanName = (r.name || '').trim();
    if (!cleanName) continue;
    // Exclude non-recipe / incomplete records (e.g. header-only documents)
    if (!Array.isArray(r.ingredients) || r.ingredients.length === 0) continue;
    if (!Array.isArray(r.instructions) || r.instructions.length === 0) continue;
    const key = cleanName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    active.push(r);
  }
  return active;
}

const PURE_GREETING_PATTERN =
  /^(?:hi+|hello+|hey+|heya|namaste|namaskar|salam|assalam(?:\s+o)?\s+alaikum|good\s+(?:morning|afternoon|evening)|greetings|yo)(?:\s+(?:there|chef|smartchef(?:\s+ai)?|everyone|friend|bot|assistant))?[!.,\s]*$/i;

const CATALOG_PATTERNS = [
  /how many recipes/i,
  /number of recipes/i,
  /total(?: number of)? recipes/i,
  /recipe count/i,
  /count (?:of |the )?recipes/i,
  /what recipes/i,
  /which recipes/i,
  /names? of (?:all |the |your |available )?recipes/i,
  /recipe names/i,
  /recipe categories/i,
  /(?:what|which|list|show)(?: all)?(?: the| your| available)? categories/i,
  /categories (?:of recipes|available|do you have|are in)/i,
  /list (all )?(your |the |available |stored )?recipes/i,
  /show (all |me )?(available |stored |your )?recipes/i,
  /available recipes/i,
  /all recipes/i,
  /recipes (?:do you know|you know|are available|are stored|in (?:your |the )?database|can you (?:share|show|make))/i,
  /what can you cook/i,
  /what do you have/i,
  /kaunsi recipes/i,
  /kaun se recipes/i,
  /kitni recipes/i,
  /kitne recipes/i,
  /kya kya recipes/i,
  /कौन ?सी रेसिपी/i,
  /कितनी रेसिपी/i,
];

const FOLLOWUP_PATTERNS = [
  /\b(step|steps|first|second|third|fourth|fifth|sixth|last|next|previous|repeat|again)\b/i,
  /\bhow much\b/i,
  /\bhow many\b/i,
  /\bquantity\b/i,
  /\bquantities\b/i,
  /\bsubstitute\b|\bsubstitution\b|\breplace\b|\balternative\b|\binstead of\b/i,
  /\bwithout\b/i,
  /\bprep(aration)? time\b|\bcook(ing)? time\b|\bservings?\b|\bdifficulty\b|\bnotes?\b/i,
  /\bingredients?\b/i,
  /\binstructions?\b/i,
  /\bthis recipe\b|\bthat recipe\b|\bthe recipe\b|\bit\b/i,
  /\bkitna\b|\bkitni\b|\bbadle\b/i,
];

export function retrieveRecipesForQuery(
  query: string,
  allRecipes: AdminRecipe[],
  history: ChatMessage[]
): RetrievalResult {
  const activeRecipes = getActiveIndividualRecipes(allRecipes);
  const trimmed = query.trim();

  // 1. Always recognize recipe-count / catalog / recipe-name / category questions
  //    even when the database currently has 0 recipes.
  if (CATALOG_PATTERNS.some((re) => re.test(trimmed))) {
    return {
      intent: 'catalog',
      matchedRecipes: activeRecipes.slice(0, 100),
      isAmbiguous: false,
    };
  }

  // 2. Recognize pure conversational greetings (never treat "Hello, <off-topic>" as greeting).
  if (PURE_GREETING_PATTERN.test(trimmed)) {
    return {
      intent: 'greeting',
      matchedRecipes: [],
      isAmbiguous: false,
    };
  }

  if (activeRecipes.length === 0) {
    return { intent: 'none', matchedRecipes: [], isAmbiguous: false };
  }

  const normQuery = normalizeText(trimmed);

  // 3. Score every active recipe against query
  const qTokens = tokenize(trimmed);
  const scored: Array<{ recipe: AdminRecipe; score: number; nameHit: boolean; categoryHit: boolean }> = [];

  for (const recipe of activeRecipes) {
    const nameNorm = normalizeText(recipe.name);
    const aliasNorms = (recipe.aliases ?? []).map(normalizeText).filter(Boolean);
    const catNorm = normalizeText(recipe.category);
    const nameTokens = tokenize(recipe.name, true).map(canonicalizeToken);
    const aliasTokens = (recipe.aliases ?? []).flatMap((a) => tokenize(a, true)).map(canonicalizeToken);
    const catTokens = tokenize(recipe.category, true).map(canonicalizeToken);
    const ingTokens = recipe.ingredients.flatMap((i) => tokenize(i.name, true)).map(canonicalizeToken);

    let score = 0;
    let nameHit = false;
    let categoryHit = false;

    // Exact phrase match inside query
    if (nameNorm && normQuery.includes(nameNorm)) {
      score += 120;
      nameHit = true;
    }
    for (const al of aliasNorms) {
      if (al.length >= 3 && normQuery.includes(al)) {
        score += 110;
        nameHit = true;
      }
    }
    if (catNorm && catNorm.length >= 4 && normQuery.includes(catNorm)) {
      score += 45;
      categoryHit = true;
    }

    // Token-level matching
    for (const qt of qTokens) {
      if (nameTokens.some((nt) => tokenMatches(qt, nt))) {
        score += 40;
        nameHit = true;
      } else if (aliasTokens.some((at) => tokenMatches(qt, at))) {
        score += 36;
        nameHit = true;
      } else if (catTokens.some((ct) => tokenMatches(qt, ct))) {
        score += 28;
        categoryHit = true;
      } else if (ingTokens.some((it) => tokenMatches(qt, it))) {
        score += 14;
      }
    }

    if (score > 0) {
      scored.push({ recipe, score, nameHit, categoryHit });
    }
  }

  scored.sort((a, b) => b.score - a.score);

  // Determine strong matches
  const strongNameOrCat = scored.filter((s) => (s.nameHit || s.categoryHit) && s.score >= 28);
  if (strongNameOrCat.length > 0) {
    const topScore = strongNameOrCat[0].score;
    // Keep top matches within close range or same category
    const close = strongNameOrCat.filter((s) => s.score >= Math.max(28, topScore * 0.55));
    const exactWinners = strongNameOrCat.filter((s) => s.score >= 110);
    const chosen = exactWinners.length > 0 && exactWinners.length < close.length ? exactWinners : close;
    const isAmbiguous = chosen.length > 1 && chosen.every((c) => c.nameHit) && !chosen[0].categoryHit;
    return {
      intent: 'matched',
      matchedRecipes: chosen.slice(0, 8).map((c) => c.recipe),
      isAmbiguous,
    };
  }

  // 3. Check if this is a follow-up referencing the previously discussed recipe(s) in chat
  const lastAssistantWithRecipe = [...history]
    .reverse()
    .find((m) => m.role === 'assistant' && m.matchedRecipes && m.matchedRecipes.length > 0);

  if (lastAssistantWithRecipe && (FOLLOWUP_PATTERNS.some((re) => re.test(query)) || scored.length > 0)) {
    const prevIds = new Set(lastAssistantWithRecipe.matchedRecipes!.map((r) => r.id));
    const prevRecipes = activeRecipes.filter((r) => prevIds.has(r.id));
    if (prevRecipes.length > 0) {
      // Only fall back to follow-up if the query doesn't clearly name a DIFFERENT unknown dish
      // (heuristic: if there's an ingredient match inside prevRecipes or explicit follow-up phrase)
      if (FOLLOWUP_PATTERNS.some((re) => re.test(query))) {
        return {
          intent: 'followup',
          matchedRecipes: prevRecipes,
          isAmbiguous: prevRecipes.length > 1,
        };
      }
    }
  }

  // 4. Ingredient-only match (e.g. "recipes with paneer", "what has garlic?")
  if (scored.length > 0 && scored[0].score >= 14) {
    const ingMatches = scored.filter((s) => s.score >= 14).slice(0, 6);
    // Avoid returning unrelated ingredient match for generic cooking questions that might actually name an unknown recipe
    if (/\b(with|using|contains|has|ingredient)\b/i.test(query) || ingMatches.length <= 3) {
      return {
        intent: 'matched',
        matchedRecipes: ingMatches.map((m) => m.recipe),
        isAmbiguous: ingMatches.length > 1,
      };
    }
  }

  return { intent: 'none', matchedRecipes: [], isAmbiguous: false };
}

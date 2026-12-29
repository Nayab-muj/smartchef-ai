import type { AdminRecipe, RecipeDifficulty, RecipeIngredient } from '../shared/types.js';
import { makeId } from './db.js';

function normalizeDifficulty(val: unknown): RecipeDifficulty {
  const s = String(val || '').toLowerCase();
  if (s.includes('hard') || s.includes('adv')) return 'Hard';
  if (s.includes('med') || s.includes('inter')) return 'Medium';
  return 'Easy';
}

function toTitleCaseIfAllCaps(name: string): string {
  const letters = name.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 3 && letters === letters.toUpperCase()) {
    return name
      .toLowerCase()
      .replace(/\b([a-z])/g, (m) => m.toUpperCase());
  }
  return name;
}

function parseQtyAndUnit(rawVal: string, fallbackName: string): RecipeIngredient {
  const val = rawVal.replace(/\s+/g, ' ').trim();
  const baseName = fallbackName.replace(/\s+/g, ' ').trim().slice(0, 120);

  if (!val) return { name: baseName, quantity: '' };

  // Handle "approximately 3 cups, adjusted for the rice and cooking method" without losing words
  const commaNote = val.match(/^((?:approximately|approx\.?|about)?\s*\d+(?:\.\d+|\/\d+)?)\s+([^,]{1,28}),\s*(.+)$/i);
  if (commaNote && val.length > 40) {
    return {
      name: `${baseName} (${commaNote[3].trim()})`.slice(0, 120),
      quantity: commaNote[1].trim().slice(0, 40),
      unit: commaNote[2].trim().slice(0, 30),
    };
  }

  // Handle "500 g", "1/2 cup", "3 medium, thinly sliced", "4 tbsp total", "approximately 1 cup", "1 (optional)"
  const qtyUnit = val.match(/^((?:approximately|approx\.?|about)?\s*\d+(?:\.\d+|\/\d+)?)(?:\s+(.+))?$/i);
  if (qtyUnit) {
    const qty = qtyUnit[1].trim();
    const rest = (qtyUnit[2] || '').trim();
    if (rest && rest.length <= 30) {
      return {
        name: baseName,
        quantity: qty.slice(0, 40),
        unit: rest.slice(0, 30),
      };
    }
    if (!rest) {
      return { name: baseName, quantity: qty.slice(0, 40) };
    }
  }

  return {
    name: baseName,
    quantity: val.slice(0, 40),
  };
}

function parseIngredientLine(line: string): RecipeIngredient | null {
  const cleaned = line.replace(/^(?:[-*•]+|\d+[.)])\s+/, '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;

  // Format: "Name | qty | unit"
  if (cleaned.includes('|')) {
    const parts = cleaned.split('|').map((p) => p.trim());
    if (!parts[0]) return null;
    return {
      name: parts[0].slice(0, 120),
      quantity: (parts[1] || '').slice(0, 40),
      unit: parts[2] ? parts[2].slice(0, 30) : undefined,
    };
  }

  // Format: "2 cups basmati rice"
  const leadMatch = cleaned.match(
    /^(\d+(?:\.\d+|\/\d+)?)\s*(cups?|tbsp|tsp|tablespoons?|teaspoons?|kg|g|grams?|ml|l|litres?|liters?|pcs?|pieces?|cloves?|pinch|bunch|sprigs?|medium|large|small)?\s+(.+)$/i
  );
  if (leadMatch) {
    return {
      name: leadMatch[3].trim().slice(0, 120),
      quantity: leadMatch[1].trim().slice(0, 40),
      unit: leadMatch[2] ? leadMatch[2].trim().slice(0, 30) : undefined,
    };
  }

  // Format: "Chicken: 500 g" or "Salt: as needed" or "Basmati rice - 2 cups"
  const colonMatch = cleaned.match(/^([^:]+?):\s*(.+)$/);
  if (colonMatch) {
    return parseQtyAndUnit(colonMatch[2], colonMatch[1]);
  }
  const dashMatch = cleaned.match(/^(.+?)\s+[-–]\s+(.+)$/);
  if (dashMatch) {
    return parseQtyAndUnit(dashMatch[2], dashMatch[1]);
  }

  return { name: cleaned.slice(0, 120), quantity: '' };
}

function buildAdminRecipe(obj: Record<string, unknown>, requireComplete = false): AdminRecipe | null {
  const name = String(obj.name || obj.title || obj.recipeName || '').trim().slice(0, 140);
  if (!name) return null;

  let ingredients: RecipeIngredient[] = [];
  if (Array.isArray(obj.ingredients)) {
    ingredients = obj.ingredients
      .map((item) => {
        if (typeof item === 'string') return parseIngredientLine(item);
        if (item && typeof item === 'object') {
          const io = item as Record<string, unknown>;
          const nm = String(io.name || '').trim();
          if (!nm) return null;
          return {
            name: nm.slice(0, 120),
            quantity: String(io.quantity ?? '').trim().slice(0, 40),
            unit: io.unit ? String(io.unit).trim().slice(0, 30) : undefined,
          };
        }
        return null;
      })
      .filter((x): x is RecipeIngredient => x !== null);
  } else if (typeof obj.ingredients === 'string') {
    const rawStr = obj.ingredients.trim();
    const parts = /[;\n]/.test(rawStr)
      ? rawStr.split(/[;\n]/)
      : rawStr.includes('|')
      ? rawStr.split('|')
      : [rawStr];
    ingredients = parts
      .map(parseIngredientLine)
      .filter((x): x is RecipeIngredient => x !== null);
  }

  let instructions: string[] = [];
  if (Array.isArray(obj.instructions)) {
    instructions = obj.instructions
      .map((s) => String(s).replace(/^\d+[.)]\s*/, '').trim())
      .filter(Boolean)
      .slice(0, 60);
  } else if (typeof obj.instructions === 'string') {
    instructions = obj.instructions
      .split(/[;|\n]/)
      .map((s) => s.replace(/^\d+[.)]\s*/, '').trim())
      .filter(Boolean)
      .slice(0, 60);
  }

  if (requireComplete && (ingredients.length === 0 || instructions.length === 0)) {
    return null;
  }

  const now = new Date().toISOString();
  const aliases = Array.isArray(obj.aliases)
    ? obj.aliases.map((a) => String(a).trim()).filter(Boolean).slice(0, 15)
    : typeof obj.aliases === 'string'
    ? obj.aliases.split(',').map((a) => a.trim()).filter(Boolean).slice(0, 15)
    : undefined;

  return {
    id: makeId('rcp'),
    name,
    category: String(obj.category || 'Other').trim().slice(0, 60) || 'Other',
    ingredients,
    prepTimeMinutes: Math.max(0, Math.min(1440, Number(obj.prepTimeMinutes ?? obj.prepTime) || 0)),
    cookTimeMinutes: Math.max(0, Math.min(1440, Number(obj.cookTimeMinutes ?? obj.cookTime) || 0)),
    servings: Math.max(1, Math.min(100, Number(obj.servings) || 1)),
    instructions,
    difficulty: normalizeDifficulty(obj.difficulty),
    notes: obj.notes ? String(obj.notes).trim().slice(0, 2000) : undefined,
    aliases,
    createdAt: now,
    updatedAt: now,
  };
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

export function parseRecipesFromJson(rawText: string): AdminRecipe[] {
  const cleaned = rawText.replace(/^\uFEFF/, '').trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned) as unknown;
  } catch {
    throw new Error(
      'Invalid JSON file. Upload a valid JSON array of recipe objects (or use a .txt/.md file for plain-text recipes).'
    );
  }

  let arr: unknown[];
  if (Array.isArray(parsed)) {
    arr = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.recipes)) arr = obj.recipes;
    else if (Array.isArray(obj.data)) arr = obj.data;
    else if (Array.isArray(obj.items)) arr = obj.items;
    else arr = [parsed];
  } else {
    return [];
  }

  const out: AdminRecipe[] = [];
  for (const item of arr.slice(0, 500)) {
    if (!item || typeof item !== 'object') continue;
    const r = buildAdminRecipe(item as Record<string, unknown>, true);
    if (r) out.push(r);
  }
  return out;
}

export function parseRecipesFromCsv(rawText: string): AdminRecipe[] {
  const lines = rawText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const out: AdminRecipe[] = [];
  for (const line of lines.slice(1, 501)) {
    const cols = parseCsvLine(line);
    const obj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      const val = (cols[idx] ?? '').trim();
      if (h === 'name' || h === 'recipe name' || h === 'title') obj.name = val;
      else if (h === 'category') obj.category = val;
      else if (h === 'ingredients') obj.ingredients = val;
      else if (h === 'instructions' || h === 'steps') obj.instructions = val;
      else if (h.includes('prep')) obj.prepTimeMinutes = Number(val) || 0;
      else if (h.includes('cook')) obj.cookTimeMinutes = Number(val) || 0;
      else if (h.includes('serving')) obj.servings = Number(val) || 1;
      else if (h.includes('diff')) obj.difficulty = val;
      else if (h.includes('note')) obj.notes = val;
      else if (h.includes('alias')) obj.aliases = val;
    });
    const r = buildAdminRecipe(obj, true);
    if (r) out.push(r);
  }
  return out;
}

function parseSingleRecipeTextBlock(block: string): AdminRecipe | null {
  const flat = block.replace(/\s+/g, ' ').trim();
  if (!flat) return null;

  // Case 1: Section-header style ("RECIPE 1: NAME ... Category: ... Ingredients: ... Instructions: ...")
  const recipeHeaderMatch = block.match(/^\s*(?:#+\s*)?RECIPE\s+\d+\s*[:–—-]\s*(.+)$/im);
  const hasInlineSections = /\bIngredients:\s*/i.test(flat) && /\b(?:Instructions|Steps|Method):\s*/i.test(flat);

  if (recipeHeaderMatch || hasInlineSections) {
    // Strip trailing checklist / verification instructions if attached to the last recipe
    const bodyRaw = block
      .split(/\n\s*(?:#+\s*)?(?:IMPORT AND VERIFICATION CHECKLIST|VERIFICATION CHECKLIST|FINAL RESPONSE FORMAT\b)/i)[0]
      .trim();

    const obj: Record<string, unknown> = {};
    const lines = bodyRaw.split('\n');
    let bodyText = bodyRaw;

    if (recipeHeaderMatch) {
      obj.name = toTitleCaseIfAllCaps(recipeHeaderMatch[1].trim());
      bodyText = bodyRaw.slice(bodyRaw.indexOf(recipeHeaderMatch[0]) + recipeHeaderMatch[0].length).trim();
    } else if (lines.length > 0 && !/^[A-Za-z ]+:/.test(lines[0].trim())) {
      obj.name = toTitleCaseIfAllCaps(lines[0].replace(/^#+\s*/, '').trim());
      bodyText = lines.slice(1).join('\n').trim();
    }

    const joined = bodyText.replace(/\s+/g, ' ').trim();

    const getField = (pattern: RegExp): string | undefined => {
      const m = joined.match(pattern);
      return m?.[1]?.trim();
    };

    const nameField = getField(/\b(?:Name|Recipe Name|Title):\s*(.+?)(?=\s+(?:Category|Difficulty|Preparation time|Prep time|Cooking time|Cook time|Total time|Servings|Serves|Aliases|Ingredients):|$)/i);
    if (!obj.name && nameField) obj.name = toTitleCaseIfAllCaps(nameField);

    const cat = getField(/\bCategory:\s*(.+?)(?=\s+(?:Difficulty|Preparation time|Prep time|Cooking time|Cook time|Total time|Servings|Serves|Aliases|Ingredients):|$)/i);
    if (cat) obj.category = cat;

    const diff = getField(/\bDifficulty:\s*(.+?)(?=\s+(?:Preparation time|Prep time|Cooking time|Cook time|Total time|Servings|Serves|Aliases|Category|Ingredients):|$)/i);
    if (diff) obj.difficulty = diff;

    const prep = getField(/\b(?:Preparation time|Prep time|Prep):\s*(\d+)/i);
    if (prep) obj.prepTimeMinutes = parseInt(prep, 10) || 0;

    const cook = getField(/\b(?:Cooking time|Cook time|Cook):\s*(\d+)/i);
    if (cook) obj.cookTimeMinutes = parseInt(cook, 10) || 0;

    const total = getField(/\bTotal time:\s*([^S]+?)(?=\s+(?:Servings|Serves|Aliases|Ingredients):|$)/i);

    const servings = getField(/\b(?:Servings|Serves):\s*(\d+)/i);
    if (servings) obj.servings = parseInt(servings, 10) || 1;

    const aliases = getField(/\b(?:Aliases|Also known as):\s*(.+?)(?=\s+(?:Category|Difficulty|Ingredients):|$)/i);
    if (aliases) obj.aliases = aliases;

    // Extract Ingredients section
    const ingMatch = joined.match(/\bIngredients:\s*(.+?)(?=\s+(?:Instructions|Steps|Method):|$)/i);
    const ings: string[] = [];
    if (ingMatch) {
      const ingSection = ingMatch[1].trim();
      const parts = ingSection.split(/(?:^|\s+)[-*•]\s+/).map((p) => p.trim()).filter(Boolean);
      for (const p of parts) {
        ings.push(p);
      }
    }

    // Extract Instructions section
    const instMatch = joined.match(
      /\b(?:Instructions|Steps|Method):\s*(.+?)(?=\s+(?:Serving suggestions|Food safety notes|Additional notes|Notes):|$)/i
    );
    const insts: string[] = [];
    if (instMatch) {
      const instSection = instMatch[1].trim();
      const numberedParts = instSection
        .split(/(?:^|\s+)\d+[.)]\s+/)
        .map((p) => p.trim())
        .filter(Boolean);
      insts.push(...numberedParts);
    }

    const noteParts: string[] = [];
    if (total) noteParts.push(`Total time: ${total.replace(/\.$/, '')}.`);
    const servingSug = getField(/\bServing suggestions:\s*(.+?)(?=\s+(?:Food safety notes|Additional notes|Notes):|$)/i);
    if (servingSug) noteParts.push(`Serving suggestions: ${servingSug}`);
    const safety = getField(/\bFood safety notes:\s*(.+?)(?=\s+(?:Serving suggestions|Additional notes|Notes):|$)/i);
    if (safety) noteParts.push(`Food safety notes: ${safety}`);
    const extraNotes = getField(/(?<!Food safety )(?<!Additional )\b(?:Additional notes|Notes):\s*(.+)$/i);
    if (extraNotes) noteParts.push(extraNotes);

    obj.ingredients = ings;
    obj.instructions = insts;
    if (noteParts.length > 0) obj.notes = noteParts.join('\n');

    return buildAdminRecipe(obj, true);
  }

  // Case 2: Classic line-by-line key/value format
  const lines = block.split('\n');
  const obj: Record<string, unknown> = {};
  let mode: 'none' | 'ingredients' | 'instructions' | 'notes' = 'none';
  const ings: string[] = [];
  const insts: string[] = [];
  const noteLines: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const kv = line.match(/^([A-Za-z ]+):\s*(.*)$/);
    if (kv) {
      const key = kv[1].trim().toLowerCase();
      const val = kv[2].trim();
      if (key === 'name' || key === 'recipe' || key === 'recipe name' || key === 'title') {
        obj.name = val;
        mode = 'none';
        continue;
      }
      if (key === 'category') {
        obj.category = val;
        mode = 'none';
        continue;
      }
      if (key === 'difficulty') {
        obj.difficulty = val;
        mode = 'none';
        continue;
      }
      if (key === 'prep time' || key === 'prep' || key === 'preparation time') {
        obj.prepTimeMinutes = parseInt(val, 10) || 0;
        mode = 'none';
        continue;
      }
      if (key === 'cook time' || key === 'cook' || key === 'cooking time') {
        obj.cookTimeMinutes = parseInt(val, 10) || 0;
        mode = 'none';
        continue;
      }
      if (key === 'servings' || key === 'serves') {
        obj.servings = parseInt(val, 10) || 1;
        mode = 'none';
        continue;
      }
      if (key === 'aliases' || key === 'also known as') {
        obj.aliases = val;
        mode = 'none';
        continue;
      }
      if (key === 'ingredients') {
        mode = 'ingredients';
        if (val) ings.push(val);
        continue;
      }
      if (key === 'instructions' || key === 'steps' || key === 'method') {
        mode = 'instructions';
        if (val) insts.push(val);
        continue;
      }
      if (key === 'notes' || key === 'additional notes' || key === 'serving suggestions' || key === 'food safety notes') {
        mode = 'notes';
        if (val) noteLines.push(key === 'notes' || key === 'additional notes' ? val : `${kv[1].trim()}: ${val}`);
        continue;
      }
    }

    if (mode === 'ingredients') ings.push(line);
    else if (mode === 'instructions') insts.push(line);
    else if (mode === 'notes') noteLines.push(line);
    else if (!obj.name && !line.startsWith('#')) obj.name = line;
    else if (!obj.name && line.startsWith('#')) obj.name = line.replace(/^#+\s*/, '');
  }

  obj.ingredients = ings;
  obj.instructions = insts;
  if (noteLines.length) obj.notes = noteLines.join('\n');

  return buildAdminRecipe(obj, true);
}

export function parseRecipesFromText(rawText: string): AdminRecipe[] {
  const normalized = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  // Split multi-recipe documents starting with "RECIPE 1:", "RECIPE 2:", etc.
  // Discard any preamble/title/instructions before "RECIPE 1:".
  const numberedHeaderRegex = /^(?:#+\s*)?RECIPE\s+\d+\s*[:–—-]\s*.+$/gim;
  const headerMatches = [...normalized.matchAll(numberedHeaderRegex)];
  let blocks: string[];

  if (headerMatches.length > 0) {
    blocks = headerMatches.map((m, idx) => {
      const start = m.index ?? 0;
      const end = idx + 1 < headerMatches.length ? (headerMatches[idx + 1].index ?? normalized.length) : normalized.length;
      return normalized.slice(start, end).trim();
    });
  } else {
    blocks = normalized.split(/\n-{3,}\n/).map((b) => b.trim()).filter(Boolean);
  }

  const out: AdminRecipe[] = [];
  for (const block of blocks.slice(0, 500)) {
    const r = parseSingleRecipeTextBlock(block);
    if (r) out.push(r);
  }
  return out;
}

export function parseUploadedRecipeFile(fileName: string, content: string): AdminRecipe[] {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.json')) return parseRecipesFromJson(content);
  if (lower.endsWith('.csv')) return parseRecipesFromCsv(content);
  if (lower.endsWith('.txt') || lower.endsWith('.md')) return parseRecipesFromText(content);
  throw new Error('Unsupported document format. Upload a .json, .csv, .txt, or .md file.');
}

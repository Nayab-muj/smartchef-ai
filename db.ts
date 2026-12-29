import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AdminRecipe,
  ChatMessage,
  Conversation,
  RecipeDifficulty,
  RecipeIngredient,
  SupportedLanguage,
  UserProfile,
} from '../shared/types.js';

export interface StoredUser {
  id: string;
  name: string;
  email: string;
  passwordHash: string | null;
  role: 'guest' | 'user' | 'admin';
  isGuest: boolean;
  language: SupportedLanguage;
  createdAt: string;
}

export interface StoredSession {
  tokenHash: string;
  userId: string;
  isAdminSession?: boolean;
  createdAt: string;
  expiresAt: string;
}

export interface DatabaseSchema {
  users: StoredUser[];
  sessions: StoredSession[];
  conversations: Conversation[];
  messages: ChatMessage[];
  adminRecipes: AdminRecipe[];
  adminCredentialHash: string | null;
}

const BASE_DATA_DIR = path.resolve(process.cwd(), '.data');
const DB_FILE = path.resolve(BASE_DATA_DIR, 'smartchef-db.json');

if (!DB_FILE.startsWith(BASE_DATA_DIR + path.sep)) {
  throw new Error('Resolved database path escapes data directory');
}

function createInitialDb(): DatabaseSchema {
  return {
    users: [],
    sessions: [],
    conversations: [],
    messages: [],
    adminRecipes: [],
    adminCredentialHash: null,
  };
}

let cachedDb: DatabaseSchema | null = null;

function ensureDataDir(): void {
  if (!fs.existsSync(BASE_DATA_DIR)) {
    fs.mkdirSync(BASE_DATA_DIR, { recursive: true });
  }
}

function migrateLegacyRecipes(rawRecipes: unknown[]): AdminRecipe[] {
  const out: AdminRecipe[] = [];
  const now = new Date().toISOString();
  for (const r of rawRecipes) {
    if (!r || typeof r !== 'object') continue;
    const obj = r as Record<string, unknown>;
    const name = String(obj.name || obj.title || '').trim();
    if (!name) continue;
    const rawIngs = Array.isArray(obj.ingredients) ? obj.ingredients : [];
    const ingredients: RecipeIngredient[] = rawIngs
      .map((it) => {
        if (typeof it === 'string') return { name: it, quantity: '' };
        const io = (it ?? {}) as Record<string, unknown>;
        return {
          name: String(io.name || '').trim(),
          quantity: String(io.quantity ?? '').trim(),
          unit: io.unit ? String(io.unit).trim() : undefined,
        };
      })
      .filter((i) => i.name.length > 0);
    const rawInst = Array.isArray(obj.instructions) ? obj.instructions : [];
    const instructions = rawInst.map((s) => String(s).trim()).filter(Boolean);
    const diffRaw = String(obj.difficulty || 'Easy').toLowerCase();
    const difficulty: RecipeDifficulty = diffRaw.includes('hard') || diffRaw.includes('adv')
      ? 'Hard'
      : diffRaw.includes('med') || diffRaw.includes('inter')
      ? 'Medium'
      : 'Easy';

    out.push({
      id: typeof obj.id === 'string' && obj.id.startsWith('rcp_') ? obj.id : makeId('rcp'),
      name: name.slice(0, 140),
      category: String(obj.category || obj.cuisine || 'Other').slice(0, 60),
      ingredients,
      prepTimeMinutes: Math.max(0, Number(obj.prepTimeMinutes) || 0),
      cookTimeMinutes: Math.max(0, Number(obj.cookTimeMinutes) || 0),
      servings: Math.max(1, Number(obj.servings) || 1),
      instructions,
      difficulty,
      imageUrl: typeof obj.imageUrl === 'string' ? obj.imageUrl : undefined,
      notes: typeof obj.notes === 'string' ? obj.notes : typeof obj.description === 'string' ? obj.description : undefined,
      aliases: Array.isArray(obj.aliases) ? obj.aliases.map(String).filter(Boolean) : undefined,
      createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : now,
      updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : now,
    });
  }
  return out;
}

export function loadDb(): DatabaseSchema {
  if (cachedDb) return cachedDb;
  ensureDataDir();
  if (fs.existsSync(DB_FILE)) {
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const usersRaw = Array.isArray(parsed.users) ? parsed.users : [];
      const users: StoredUser[] = usersRaw.map((u) => {
        const uo = (u ?? {}) as Record<string, unknown>;
        const mem = (uo.memory ?? {}) as Record<string, unknown>;
        const langCandidate = String(uo.language || mem.language || 'auto');
        const allowedLangs: SupportedLanguage[] = ['auto', 'English', 'Hindi', 'Hinglish', 'Kannada', 'Marathi', 'Urdu'];
        const language: SupportedLanguage = allowedLangs.includes(langCandidate as SupportedLanguage)
          ? (langCandidate as SupportedLanguage)
          : 'auto';
        return {
          id: String(uo.id || makeId('usr')),
          name: String(uo.name || 'User'),
          email: String(uo.email || ''),
          passwordHash: typeof uo.passwordHash === 'string' ? uo.passwordHash : null,
          role: uo.role === 'admin' ? 'admin' : uo.isGuest ? 'guest' : 'user',
          isGuest: Boolean(uo.isGuest),
          language,
          createdAt: typeof uo.createdAt === 'string' ? uo.createdAt : new Date().toISOString(),
        };
      });

      const hasAdminRecipes = Array.isArray(parsed.adminRecipes);
      const adminRecipes = hasAdminRecipes
        ? migrateLegacyRecipes(parsed.adminRecipes as unknown[])
        : Array.isArray(parsed.recipes)
        ? migrateLegacyRecipes(parsed.recipes as unknown[])
        : [];

      const conversationsRaw = Array.isArray(parsed.conversations) ? parsed.conversations : [];
      const conversations: Conversation[] = conversationsRaw.map((c) => {
        const co = (c ?? {}) as Record<string, unknown>;
        return {
          id: String(co.id || makeId('cnv')),
          userId: String(co.userId || ''),
          title: String(co.title || 'New Chat'),
          createdAt: typeof co.createdAt === 'string' ? co.createdAt : new Date().toISOString(),
          updatedAt: typeof co.updatedAt === 'string' ? co.updatedAt : new Date().toISOString(),
          messageCount: Number(co.messageCount) || 0,
          lastMessagePreview: typeof co.lastMessagePreview === 'string' ? co.lastMessagePreview : undefined,
        };
      });

      const messagesRaw = Array.isArray(parsed.messages) ? parsed.messages : [];
      const messages: ChatMessage[] = messagesRaw.map((m) => {
        const mo = (m ?? {}) as Record<string, unknown>;
        return {
          id: String(mo.id || makeId('msg')),
          conversationId: String(mo.conversationId || ''),
          role: mo.role === 'user' ? 'user' : 'assistant',
          content: String(mo.content || ''),
          matchedRecipes: Array.isArray(mo.matchedRecipes) ? (mo.matchedRecipes as ChatMessage['matchedRecipes']) : undefined,
          createdAt: typeof mo.createdAt === 'string' ? mo.createdAt : new Date().toISOString(),
          isError: Boolean(mo.isError),
        };
      });

      cachedDb = {
        users,
        sessions: Array.isArray(parsed.sessions) ? (parsed.sessions as StoredSession[]) : [],
        conversations,
        messages,
        adminRecipes,
        adminCredentialHash: typeof parsed.adminCredentialHash === 'string' ? parsed.adminCredentialHash : null,
      };
      return cachedDb;
    } catch {
      try {
        fs.copyFileSync(DB_FILE, `${DB_FILE}.bak-${Date.now()}`);
      } catch {
        // ignore backup error
      }
    }
  }
  cachedDb = createInitialDb();
  saveDb();
  return cachedDb;
}

export function saveDb(): void {
  if (!cachedDb) return;
  ensureDataDir();
  const tmpFile = `${DB_FILE}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(cachedDb, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

export function toPublicUser(user: StoredUser, isAdminSession = false): UserProfile {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: isAdminSession || user.role === 'admin' ? 'admin' : user.role,
    isGuest: user.isGuest,
    language: user.language,
    createdAt: user.createdAt,
  };
}

export function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

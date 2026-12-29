import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import {
  checkAdminPasscode,
  clearSessionCookie,
  createGuestUser,
  createSession,
  hashPassword,
  isAdminConfigured,
  requireAdmin,
  requireAuth,
  resolveUserFromRequest,
  revokeOtherAdminSessions,
  revokeSession,
  setSessionCookie,
  verifyPassword,
  type AuthenticatedRequest,
} from './server/auth.js';
import { loadDb, makeId, saveDb, toPublicUser } from './server/db.js';
import {
  generateTitleForConversation,
  OFF_TOPIC_MSG,
  streamStrictRecipeReply,
  UNKNOWN_RECIPE_MSG,
} from './server/gemini.js';
import { parseUploadedRecipeFile } from './server/recipeParser.js';
import { retrieveRecipesForQuery } from './server/retrieval.js';
import type {
  AdminRecipe,
  ChatMessage,
  RecipeDifficulty,
  RecipeIngredient,
  SupportedLanguage,
} from './shared/types.js';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '8mb' }));

const ALLOWED_LANGS = new Set<SupportedLanguage>([
  'auto',
  'English',
  'Hindi',
  'Hinglish',
  'Kannada',
  'Marathi',
  'Urdu',
]);

const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_DOC_BYTES = 5 * 1024 * 1024;

// Sliding-window in-memory rate limiter with periodic stale bucket pruning
const rateBuckets = new Map<string, number[]>();
let rateCheckCount = 0;
function rateLimit(maxPerMinute: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${req.ip || 'anon'}:${req.path}`;
    const now = Date.now();
    rateCheckCount++;
    if (rateCheckCount % 200 === 0 && rateBuckets.size > 500) {
      for (const [k, ts] of rateBuckets.entries()) {
        const kept = ts.filter((t) => now - t < 60_000);
        if (kept.length === 0) rateBuckets.delete(k);
        else rateBuckets.set(k, kept);
      }
    }
    const hits = (rateBuckets.get(key) ?? []).filter((t) => now - t < 60_000);
    if (hits.length >= maxPerMinute) {
      res.status(429).json({ error: 'Too many requests. Please pause briefly and try again.' });
      return;
    }
    hits.push(now);
    rateBuckets.set(key, hits);
    next();
  };
}

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

function sanitizeImageDataUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const trimmed = raw.trim();
  if (trimmed.startsWith('data:')) {
    const match = trimmed.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match || !ALLOWED_IMAGE_MIME.has(match[1])) {
      throw new Error('Recipe image must be a valid JPEG, PNG, or WebP file.');
    }
    const bytes = Buffer.byteLength(match[2], 'base64');
    if (bytes > MAX_IMAGE_BYTES) {
      throw new Error('Recipe image must be under 2 MB.');
    }
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // invalid URL
  }
  throw new Error('Recipe image must be a valid http(s) URL or uploaded JPEG/PNG/WebP image.');
}

function validateRecipePayload(body: Record<string, unknown>, existing?: AdminRecipe): AdminRecipe {
  const name = String(body.name ?? existing?.name ?? '').trim().slice(0, 140);
  if (!name) throw new Error('Recipe name is required.');

  const category = String(body.category ?? existing?.category ?? 'Other').trim().slice(0, 60) || 'Other';

  const rawIngs = Array.isArray(body.ingredients) ? body.ingredients : existing?.ingredients ?? [];
  const ingredients: RecipeIngredient[] = rawIngs
    .slice(0, 80)
    .map((it) => {
      if (typeof it === 'string') return { name: it.trim().slice(0, 120), quantity: '' };
      const io = (it ?? {}) as Record<string, unknown>;
      return {
        name: String(io.name || '').trim().slice(0, 120),
        quantity: String(io.quantity ?? '').trim().slice(0, 40),
        unit: io.unit ? String(io.unit).trim().slice(0, 30) : undefined,
      };
    })
    .filter((i) => i.name.length > 0);
  if (ingredients.length === 0) throw new Error('At least one ingredient is required.');

  const rawInst = Array.isArray(body.instructions) ? body.instructions : existing?.instructions ?? [];
  const instructions = rawInst
    .slice(0, 80)
    .map((s) => String(s).trim().slice(0, 1000))
    .filter(Boolean);
  if (instructions.length === 0) throw new Error('At least one cooking instruction step is required.');

  const diffRaw = String(body.difficulty ?? existing?.difficulty ?? 'Easy').toLowerCase();
  const difficulty: RecipeDifficulty = diffRaw.includes('hard')
    ? 'Hard'
    : diffRaw.includes('med')
    ? 'Medium'
    : 'Easy';

  const imageUrl =
    body.imageUrl === '' || body.imageUrl === null
      ? undefined
      : body.imageUrl !== undefined
      ? sanitizeImageDataUrl(body.imageUrl)
      : existing?.imageUrl;

  const aliases = Array.isArray(body.aliases)
    ? body.aliases.map((a) => String(a).trim()).filter(Boolean).slice(0, 15)
    : typeof body.aliases === 'string'
    ? body.aliases.split(',').map((a) => a.trim()).filter(Boolean).slice(0, 15)
    : existing?.aliases;

  const now = new Date().toISOString();
  return {
    id: existing?.id ?? makeId('rcp'),
    name,
    category,
    ingredients,
    prepTimeMinutes: Math.max(0, Math.min(1440, Number(body.prepTimeMinutes ?? existing?.prepTimeMinutes) || 0)),
    cookTimeMinutes: Math.max(0, Math.min(1440, Number(body.cookTimeMinutes ?? existing?.cookTimeMinutes) || 0)),
    servings: Math.max(1, Math.min(100, Number(body.servings ?? existing?.servings) || 1)),
    instructions,
    difficulty,
    imageUrl,
    notes: body.notes !== undefined ? String(body.notes).trim().slice(0, 2000) || undefined : existing?.notes,
    aliases,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
}

// ========================
// Health
// ========================
app.get('/api/health', (_req, res) => {
  const db = loadDb();
  res.json({
    ok: true,
    service: 'SmartChef AI',
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    recipeCount: db.adminRecipes.length,
    timestamp: new Date().toISOString(),
  });
});

// ========================
// Auth & Session Routes
// ========================
app.get('/api/auth/session', (req, res) => {
  const existing = resolveUserFromRequest(req);
  if (existing) {
    res.json({
      user: toPublicUser(existing.user, existing.session.isAdminSession),
      token: null,
    });
    return;
  }
  const guest = createGuestUser();
  const token = createSession(guest.id, false);
  setSessionCookie(req, res, token);
  res.json({ user: toPublicUser(guest, false), token });
});

app.post('/api/auth/register', rateLimit(15), (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60);
  const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 120);
  const password = String(req.body?.password || '');
  if (!name || !email || !email.includes('@') || password.length < 8) {
    res.status(400).json({ error: 'Provide a name, valid email, and password (at least 8 characters).' });
    return;
  }
  const db = loadDb();
  if (db.users.some((u) => u.email === email && !u.isGuest)) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const existingSession = resolveUserFromRequest(req);
  let targetUser = existingSession?.user?.isGuest ? existingSession.user : null;

  if (targetUser) {
    targetUser.name = name;
    targetUser.email = email;
    targetUser.passwordHash = hashPassword(password);
    targetUser.isGuest = false;
    targetUser.role = 'user'; // Always least-privilege on self-registration
  } else {
    targetUser = {
      id: makeId('usr'),
      name,
      email,
      passwordHash: hashPassword(password),
      role: 'user',
      isGuest: false,
      language: 'auto',
      createdAt: new Date().toISOString(),
    };
    db.users.push(targetUser);
  }
  saveDb();
  const token = createSession(targetUser.id, false);
  setSessionCookie(req, res, token);
  res.status(201).json({ user: toPublicUser(targetUser, false), token });
});

app.post('/api/auth/login', rateLimit(20), (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const db = loadDb();
  const user = db.users.find((u) => u.email === email && !u.isGuest);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  const token = createSession(user.id, false);
  setSessionCookie(req, res, token);
  res.json({ user: toPublicUser(user, false), token });
});

app.post('/api/auth/logout', (req, res) => {
  const existing = resolveUserFromRequest(req);
  if (existing) revokeSession(existing.tokenHash);
  clearSessionCookie(req, res);
  const guest = createGuestUser();
  const token = createSession(guest.id, false);
  setSessionCookie(req, res, token);
  res.json({ user: toPublicUser(guest, false), token });
});

app.patch('/api/settings', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const user = db.users.find((u) => u.id === req.user!.id);
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const lang = req.body?.language as SupportedLanguage;
  if (ALLOWED_LANGS.has(lang)) {
    user.language = lang;
    saveDb();
  }
  res.json({ user: toPublicUser(user, req.session?.isAdminSession) });
});

// ========================
// Admin Auth (First-Run Setup + Passcode Login)
// ========================
app.get('/api/admin/status', requireAuth, (req: AuthenticatedRequest, res) => {
  const cfg = isAdminConfigured();
  res.json({
    configured: cfg.configured,
    viaEnv: cfg.viaEnv,
    isAdmin: Boolean(req.session?.isAdminSession || req.user?.role === 'admin'),
  });
});

app.post('/api/admin/setup', requireAuth, rateLimit(10), (req: AuthenticatedRequest, res) => {
  const cfg = isAdminConfigured();
  if (cfg.configured) {
    res.status(403).json({ error: 'Admin passcode is already configured. Please sign in.' });
    return;
  }
  const passcode = String(req.body?.passcode || '');
  if (passcode.length < 8) {
    res.status(400).json({ error: 'Choose an admin passcode of at least 8 characters.' });
    return;
  }
  if (passcode.length > 128) {
    res.status(400).json({ error: 'Admin passcode must be 128 characters or fewer.' });
    return;
  }
  const db = loadDb();
  db.adminCredentialHash = hashPassword(passcode);
  saveDb();

  if (req.sessionTokenHash) revokeSession(req.sessionTokenHash);
  const token = createSession(req.user!.id, true);
  setSessionCookie(req, res, token);
  res.status(201).json({
    ok: true,
    isAdmin: true,
    user: toPublicUser(req.user!, true),
    token,
  });
});

app.post('/api/admin/login', requireAuth, rateLimit(15), (req: AuthenticatedRequest, res) => {
  const cfg = isAdminConfigured();
  if (!cfg.configured) {
    res.status(400).json({ error: 'Admin passcode has not been set up yet.' });
    return;
  }
  const passcode = String(req.body?.passcode || '');
  if (!passcode || passcode.length > 128 || !checkAdminPasscode(passcode)) {
    res.status(401).json({ error: 'Incorrect admin passcode.' });
    return;
  }
  if (req.sessionTokenHash) revokeSession(req.sessionTokenHash);
  const token = createSession(req.user!.id, true);
  setSessionCookie(req, res, token);
  res.json({
    ok: true,
    isAdmin: true,
    user: toPublicUser(req.user!, true),
    token,
  });
});

app.post('/api/admin/change-passcode', requireAdmin, rateLimit(10), (req: AuthenticatedRequest, res) => {
  const cfg = isAdminConfigured();
  if (cfg.viaEnv) {
    res.status(409).json({
      error: 'Admin passcode is managed by the server ADMIN_PASSCODE secret. Update it in Settings > Secrets.',
    });
    return;
  }
  if (!cfg.configured) {
    res.status(400).json({ error: 'Admin passcode has not been configured yet.' });
    return;
  }
  const currentPasscode = String(req.body?.currentPasscode || '');
  const newPasscode = String(req.body?.newPasscode || '');
  if (!currentPasscode || currentPasscode.length > 128 || !checkAdminPasscode(currentPasscode)) {
    res.status(401).json({ error: 'Current admin passcode is incorrect.' });
    return;
  }
  if (newPasscode.length < 8) {
    res.status(400).json({ error: 'New admin passcode must be at least 8 characters.' });
    return;
  }
  if (newPasscode.length > 128) {
    res.status(400).json({ error: 'New admin passcode must be 128 characters or fewer.' });
    return;
  }
  if (newPasscode === currentPasscode) {
    res.status(400).json({ error: 'New passcode must be different from your current passcode.' });
    return;
  }

  const db = loadDb();
  db.adminCredentialHash = hashPassword(newPasscode);
  saveDb();

  // Invalidate every other active admin session and rotate the current one
  revokeOtherAdminSessions(undefined);
  const token = createSession(req.user!.id, true);
  setSessionCookie(req, res, token);
  res.json({
    ok: true,
    isAdmin: true,
    user: toPublicUser(req.user!, true),
    token,
  });
});

app.post('/api/admin/logout', requireAuth, (req: AuthenticatedRequest, res) => {
  if (req.sessionTokenHash) revokeSession(req.sessionTokenHash);
  const token = createSession(req.user!.id, false);
  setSessionCookie(req, res, token);
  res.json({
    ok: true,
    isAdmin: false,
    user: toPublicUser(req.user!, false),
    token,
  });
});

// ========================
// Recipes (Read-only public list + Admin-only CRUD)
// ========================
app.get('/api/recipes', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const q = String(req.query.search || '').trim().toLowerCase();
  const category = String(req.query.category || '').trim().toLowerCase();
  const list = db.adminRecipes
    .filter((r) => !category || category === 'all' || r.category.toLowerCase() === category)
    .filter(
      (r) =>
        !q ||
        r.name.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        r.ingredients.some((i) => i.name.toLowerCase().includes(q)) ||
        (r.aliases ?? []).some((a) => a.toLowerCase().includes(q))
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  res.json({ recipes: list, total: db.adminRecipes.length });
});

app.post('/api/admin/recipes', requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const recipe = validateRecipePayload((req.body ?? {}) as Record<string, unknown>);
    const db = loadDb();
    db.adminRecipes.push(recipe);
    saveDb();
    res.status(201).json({ recipe });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid recipe data.' });
  }
});

app.patch('/api/admin/recipes/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const idx = db.adminRecipes.findIndex((r) => r.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Recipe not found.' });
    return;
  }
  try {
    const updated = validateRecipePayload((req.body ?? {}) as Record<string, unknown>, db.adminRecipes[idx]);
    db.adminRecipes[idx] = updated;
    saveDb();
    res.json({ recipe: updated });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid recipe update.' });
  }
});

app.delete('/api/admin/recipes/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const before = db.adminRecipes.length;
  db.adminRecipes = db.adminRecipes.filter((r) => r.id !== req.params.id);
  if (db.adminRecipes.length === before) {
    res.status(404).json({ error: 'Recipe not found.' });
    return;
  }
  saveDb();
  res.json({ ok: true });
});

app.post('/api/admin/recipes/upload', requireAdmin, (req: AuthenticatedRequest, res) => {
  const fileName = String(req.body?.fileName || '').trim().slice(0, 140);
  const content = String(req.body?.content || '');
  if (!fileName || !content.trim()) {
    res.status(400).json({ error: 'File name and content are required.' });
    return;
  }
  if (Buffer.byteLength(content, 'utf8') > MAX_DOC_BYTES) {
    res.status(400).json({ error: 'Uploaded file must be under 5 MB.' });
    return;
  }
  try {
    const parsed = parseUploadedRecipeFile(fileName, content);
    if (parsed.length === 0) {
      res.status(400).json({ error: 'No valid recipes found in that file. Check format and try again.' });
      return;
    }
    const db = loadDb();
    let addedCount = 0;
    let updatedCount = 0;
    for (const r of parsed) {
      const existingIdx = db.adminRecipes.findIndex(
        (x) => x.name.toLowerCase() === r.name.toLowerCase()
      );
      if (existingIdx !== -1) {
        db.adminRecipes[existingIdx] = {
          ...r,
          id: db.adminRecipes[existingIdx].id,
          createdAt: db.adminRecipes[existingIdx].createdAt,
        };
        updatedCount++;
      } else {
        db.adminRecipes.push(r);
        addedCount++;
      }
    }
    saveDb();
    res.status(201).json({ addedCount, updatedCount, total: db.adminRecipes.length });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not parse uploaded file.' });
  }
});

// ========================
// Conversations & Messages
// ========================
app.get('/api/conversations', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const search = String(req.query.search || '').trim().toLowerCase();
  const conversations = db.conversations
    .filter((c) => c.userId === req.user!.id)
    .filter(
      (c) =>
        !search ||
        c.title.toLowerCase().includes(search) ||
        (c.lastMessagePreview || '').toLowerCase().includes(search)
    )
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  res.json({ conversations });
});

app.post('/api/conversations', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const now = new Date().toISOString();
  const conversation = {
    id: makeId('cnv'),
    userId: req.user!.id,
    title: String(req.body?.title || 'New Chat').trim().slice(0, 80) || 'New Chat',
    createdAt: now,
    updatedAt: now,
    messageCount: 0,
  };
  db.conversations.unshift(conversation);
  saveDb();
  res.status(201).json({ conversation });
});

app.patch('/api/conversations/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const conv = db.conversations.find((c) => c.id === req.params.id && c.userId === req.user!.id);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (typeof req.body?.title === 'string' && req.body.title.trim()) {
    conv.title = req.body.title.trim().slice(0, 80);
  }
  conv.updatedAt = new Date().toISOString();
  saveDb();
  res.json({ conversation: conv });
});

app.delete('/api/conversations/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const idx = db.conversations.findIndex((c) => c.id === req.params.id && c.userId === req.user!.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  db.conversations.splice(idx, 1);
  db.messages = db.messages.filter((m) => m.conversationId !== req.params.id);
  saveDb();
  res.json({ ok: true });
});

app.get('/api/conversations/:id/messages', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const conv = db.conversations.find((c) => c.id === req.params.id && c.userId === req.user!.id);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  const messages = db.messages.filter((m) => m.conversationId === conv.id);
  res.json({ messages });
});

app.post('/api/conversations/:id/clear', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = loadDb();
  const conv = db.conversations.find((c) => c.id === req.params.id && c.userId === req.user!.id);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  db.messages = db.messages.filter((m) => m.conversationId !== conv.id);
  conv.messageCount = 0;
  conv.lastMessagePreview = undefined;
  conv.updatedAt = new Date().toISOString();
  saveDb();
  res.json({ ok: true });
});

// ========================
// Strict Database-Only Streaming Chat Route
// ========================
app.post('/api/chat/stream', requireAuth, rateLimit(30), async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const db = loadDb();
  const conversationId = String(req.body?.conversationId || '');
  const content = String(req.body?.content || '').trim().slice(0, 4000);

  if (!content) {
    res.status(400).json({ error: 'Message cannot be empty.' });
    return;
  }

  let conv = db.conversations.find((c) => c.id === conversationId && c.userId === user.id);
  const now = new Date().toISOString();
  if (!conv) {
    conv = {
      id: conversationId && conversationId.startsWith('cnv_') ? conversationId : makeId('cnv'),
      userId: user.id,
      title: 'New Chat',
      createdAt: now,
      updatedAt: now,
      messageCount: 0,
    };
    db.conversations.unshift(conv);
  }

  const history = db.messages.filter((m) => m.conversationId === conv!.id);
  const isFirstMessage = history.length === 0;

  const userMsg: ChatMessage = {
    id: makeId('msg'),
    conversationId: conv.id,
    role: 'user',
    content,
    createdAt: new Date().toISOString(),
  };

  db.messages.push(userMsg);
  conv.messageCount = history.length + 1;
  conv.lastMessagePreview = content.slice(0, 90);
  conv.updatedAt = new Date().toISOString();
  saveDb();

  // Deterministic DB retrieval BEFORE calling Gemini
  const retrieval = retrieveRecipesForQuery(content, db.adminRecipes, history);
  const matchedRefs =
    retrieval.intent === 'matched' || retrieval.intent === 'followup'
      ? retrieval.matchedRecipes.map((r) => ({
          id: r.id,
          name: r.name,
          category: r.category,
          imageUrl: r.imageUrl,
        }))
      : undefined;

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (event: string, data: unknown) => {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const abortController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) abortController.abort();
  });

  sendEvent('meta', { conversationId: conv.id, userMessage: userMsg, matchedRecipes: matchedRefs });

  try {
    let replyText = await streamStrictRecipeReply({
      history,
      newUserContent: content,
      language: user.language || 'auto',
      catalog: db.adminRecipes,
      retrieval,
      signal: abortController.signal,
      onDelta: (text) => sendEvent('delta', { text }),
    });

    if (!replyText) {
      replyText = retrieval.intent === 'none' ? UNKNOWN_RECIPE_MSG : OFF_TOPIC_MSG;
    }

    // Only attach matched recipe image/source refs when the model did NOT refuse
    const isRefusal =
      replyText.includes("don't have this recipe in my knowledge database") ||
      replyText.includes("couldn't help you with that");

    const assistantMsg: ChatMessage = {
      id: makeId('msg'),
      conversationId: conv.id,
      role: 'assistant',
      content: replyText,
      matchedRecipes: isRefusal ? undefined : matchedRefs,
      createdAt: new Date().toISOString(),
    };

    const dbFresh = loadDb();
    dbFresh.messages.push(assistantMsg);
    const convFresh = dbFresh.conversations.find((c) => c.id === conv!.id && c.userId === user.id);
    if (convFresh) {
      convFresh.messageCount = dbFresh.messages.filter((m) => m.conversationId === convFresh.id).length;
      convFresh.lastMessagePreview = replyText.slice(0, 90);
      convFresh.updatedAt = new Date().toISOString();
    }
    saveDb();

    let updatedTitle: string | undefined;
    if (isFirstMessage && convFresh && convFresh.title === 'New Chat') {
      updatedTitle = await generateTitleForConversation(content);
      convFresh.title = updatedTitle;
      saveDb();
    }

    sendEvent('done', {
      assistantMessage: assistantMsg,
      updatedTitle,
      conversationId: conv.id,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to reach SmartChef AI.';
    const errorMsg: ChatMessage = {
      id: makeId('msg'),
      conversationId: conv.id,
      role: 'assistant',
      content: msg,
      createdAt: new Date().toISOString(),
      isError: true,
    };
    const dbFresh = loadDb();
    dbFresh.messages.push(errorMsg);
    saveDb();
    sendEvent('error', { message: msg, assistantMessage: errorMsg });
  } finally {
    res.end();
  }
});

// ========================
// Vite Dev / Static Prod
// ========================
async function startServer() {
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production' || Boolean(process.argv[1]?.endsWith('server.mjs'));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`SmartChef AI server running on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start SmartChef AI server:', err);
  process.exit(1);
});

# SmartChef AI

SmartChef AI is a simple, ChatGPT-style conversational recipe assistant that answers **exclusively from recipes provided by the administrator**. It does not search the web or invent recipes from general model knowledge.

## Features

- **Minimal Chat Interface**: New Chat, Chat History, Conversation Search, Rename/Delete, Clear Conversation, Copy response, Stop generating, Light/Dark theme, and responsive desktop/mobile layout.
- **Admin Recipe Database**: Secure Admin Recipes modal with first-run passcode setup (or `ADMIN_PASSCODE` environment variable), manual add/edit/delete, search, category filter, optional image upload, and bulk import from `.json`, `.csv`, `.txt`, or `.md` files.
- **Strict Grounded Retrieval**: Deterministic backend retrieval (`server/retrieval.ts`) matches recipe names, aliases, ingredients, categories, common misspellings, and cross-language synonyms (English, Hindi, Hinglish, Kannada, Marathi, Urdu) before passing only stored records to Gemini (`gemini-3.5-flash-lite`) for conversational formatting.
- **Exact Refusals**: Unknown recipes and non-food/unrelated questions return consistent refusal messages without inventing details.

## Configuration

Copy `.env.example` to `.env` and configure as needed:

- `GEMINI_API_KEY`: Required server-side Gemini API key (automatically injected in AI Studio).
- `ADMIN_PASSCODE` *(optional)*: Overrides the first-run setup passcode for Admin Recipes. If omitted, set it once inside **Admin Recipes** in the app.
- `SESSION_SECRET` *(optional)*: Additional server secret.
- Data persists locally in `.data/smartchef-db.json` with atomic writes.

## Scripts

- `npm run dev` — Start development server on port 3000 (`tsx server.ts`).
- `npm run lint` — Type-check with `tsc --noEmit`.
- `npm run build` — Build frontend and server bundle (`dist/server.mjs`).
- `npm start` — Run production bundle (`node dist/server.mjs`).

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Menu,
  Moon,
  RotateCcw,
  Send,
  Square,
  Sun,
  Trash2,
} from 'lucide-react';
import type {
  ChatMessage,
  Conversation,
  UserProfile,
} from '../shared/types.ts';
import avatarImg from './assets/images/smartchef_avatar_1798451607767.jpg';
import { AdminRecipesModal } from './components/AdminRecipesModal.tsx';
import { SafeMarkdown } from './components/SafeMarkdown.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import {
  clearConversationMessages,
  createConversation,
  deleteConversation,
  fetchConversationMessages,
  fetchConversations,
  fetchRecipes,
  fetchSession,
  renameConversation,
  streamChatMessage,
} from './lib/api.ts';

const STARTER_PROMPTS = [
  'What recipes do you know?',
  'Do you have any dessert recipes?',
  'Show me the ingredients for a stored recipe',
];

function isRefusalText(text: string): boolean {
  return (
    text.includes("don't have this recipe in my knowledge database") ||
    text.includes("couldn't help you with that")
  );
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('smartchef-theme');
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {
      // ignore storage errors
    }
    return 'light';
  });

  const [user, setUser] = useState<UserProfile | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [recipeCount, setRecipeCount] = useState(0);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(() => {
    try {
      return window.location.pathname === '/admin';
    } catch {
      return false;
    }
  });

  const openAdminPage = useCallback(() => {
    setAdminOpen(true);
    try {
      if (window.location.pathname !== '/admin') {
        window.history.pushState({ admin: true }, '', '/admin');
      }
    } catch {
      // ignore history errors
    }
  }, []);

  const closeAdminPage = useCallback(() => {
    setAdminOpen(false);
    try {
      if (window.location.pathname === '/admin') {
        window.history.pushState({}, '', '/');
      }
    } catch {
      // ignore history errors
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setAdminOpen(window.location.pathname === '/admin');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem('smartchef-theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const refreshConversations = useCallback(async (q?: string) => {
    const res = await fetchConversations(q);
    setConversations(res.conversations);
    return res.conversations;
  }, []);

  const refreshRecipeCount = useCallback(async () => {
    try {
      const res = await fetchRecipes();
      setRecipeCount(res.total);
    } catch {
      // ignore
    }
  }, []);

  // Boot session
  useEffect(() => {
    (async () => {
      try {
        const s = await fetchSession();
        setUser(s.user);
        await Promise.all([refreshConversations(), refreshRecipeCount()]);
      } catch (err) {
        setBootError(err instanceof Error ? err.message : 'Unable to start SmartChef AI.');
      }
    })();
  }, [refreshConversations, refreshRecipeCount]);

  // Search conversations
  useEffect(() => {
    if (!user) return;
    const t = setTimeout(() => {
      refreshConversations(searchQuery).catch(() => {});
    }, 180);
    return () => clearTimeout(t);
  }, [searchQuery, user, refreshConversations]);

  // Scroll to bottom on new messages / streaming text
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, streamingText, isStreaming]);

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  const handleSelectConversation = async (id: string) => {
    if (isStreaming) abortRef.current?.abort();
    setActiveConvId(id);
    setConfirmClear(false);
    setLoadingMessages(true);
    try {
      const res = await fetchConversationMessages(id);
      setMessages(res.messages);
    } catch {
      setMessages([]);
    } finally {
      setLoadingMessages(false);
    }
  };

  const handleNewChat = () => {
    if (isStreaming) abortRef.current?.abort();
    setActiveConvId(null);
    setMessages([]);
    setStreamingText('');
    setConfirmClear(false);
    setInput('');
    textareaRef.current?.focus();
  };

  const handleRenameConversation = async (id: string, title: string) => {
    try {
      const res = await renameConversation(id, title);
      setConversations((prev) =>
        prev.map((c) => (c.id === id ? res.conversation : c))
      );
    } catch {
      // ignore
    }
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      await deleteConversation(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeConvId === id) {
        setActiveConvId(null);
        setMessages([]);
        setConfirmClear(false);
      }
    } catch {
      // ignore
    }
  };

  const handleClearConversation = async () => {
    if (!activeConvId) return;
    try {
      await clearConversationMessages(activeConvId);
      setMessages([]);
      setConfirmClear(false);
      await refreshConversations(searchQuery);
    } catch {
      // ignore
    }
  };

  const sendMessage = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || isStreaming) return;

    setInput('');
    setConfirmClear(false);
    setIsStreaming(true);
    setStreamingText('');

    let targetConvId = activeConvId;
    if (!targetConvId) {
      try {
        const created = await createConversation('New Chat');
        targetConvId = created.conversation.id;
        setActiveConvId(targetConvId);
        setConversations((prev) => [created.conversation, ...prev]);
      } catch (err) {
        setIsStreaming(false);
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            conversationId: '',
            role: 'assistant',
            content: err instanceof Error ? err.message : 'Unable to start conversation.',
            createdAt: new Date().toISOString(),
            isError: true,
          },
        ]);
        return;
      }
    }

    const tempUserId = `tmp-${Date.now()}`;
    const optimisticUser: ChatMessage = {
      id: tempUserId,
      conversationId: targetConvId,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);

    const controller = new AbortController();
    abortRef.current = controller;

    let accumulated = '';
    try {
      await streamChatMessage(
        { conversationId: targetConvId, content: text },
        {
          onMeta: ({ userMessage }) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === tempUserId ? userMessage : m))
            );
          },
          onDelta: (chunk) => {
            accumulated += chunk;
            setStreamingText(accumulated);
          },
          onDone: ({ assistantMessage, updatedTitle, conversationId }) => {
            setStreamingText('');
            setMessages((prev) => [...prev, assistantMessage]);
            setConversations((prev) => {
              const updated = prev.map((c) =>
                c.id === conversationId
                  ? {
                      ...c,
                      title: updatedTitle || c.title,
                      lastMessagePreview: assistantMessage.content.slice(0, 90),
                      updatedAt: new Date().toISOString(),
                      messageCount: c.messageCount + 2,
                    }
                  : c
              );
              return updated.sort(
                (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
              );
            });
          },
          onError: ({ message, assistantMessage }) => {
            setStreamingText('');
            setMessages((prev) => [
              ...prev,
              assistantMessage ?? {
                id: `err-${Date.now()}`,
                conversationId: targetConvId!,
                role: 'assistant',
                content: message,
                createdAt: new Date().toISOString(),
                isError: true,
              },
            ]);
          },
        },
        controller.signal
      );
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setStreamingText('');
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            conversationId: targetConvId!,
            role: 'assistant',
            content: err instanceof Error ? err.message : 'Connection interrupted.',
            createdAt: new Date().toISOString(),
            isError: true,
          },
        ]);
      } else {
        setStreamingText('');
      }
    } finally {
      abortRef.current = null;
      setIsStreaming(false);
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // ignore clipboard failures
    }
  };

  const handleRetryLast = () => {
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    if (lastUser) sendMessage(lastUser.content);
  };

  const handleUserChange = async (newUser: UserProfile) => {
    setUser(newUser);
    const list = await refreshConversations(searchQuery).catch(() => []);
    if (activeConvId && !list.some((c) => c.id === activeConvId)) {
      setActiveConvId(null);
      setMessages([]);
    }
  };

  const activeConversation = conversations.find((c) => c.id === activeConvId) ?? null;

  if (bootError) {
    return (
      <div className="h-full flex items-center justify-center p-6 bg-[#FAF7F2] dark:bg-[#121613] text-[#1F241E] dark:text-[#F2EFE8]">
        <div className="max-w-sm text-center space-y-2">
          <h1 className="font-display text-2xl font-semibold">SmartChef AI</h1>
          <p className="text-[14px] text-[#5C6358] dark:text-[#A6B0A2]">{bootError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full flex overflow-hidden bg-[#FAF7F2] dark:bg-[#121613] text-[#1F241E] dark:text-[#F2EFE8]">
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        conversations={conversations}
        activeConversationId={activeConvId}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onNewChat={handleNewChat}
        onSelectConversation={handleSelectConversation}
        onRenameConversation={handleRenameConversation}
        onDeleteConversation={handleDeleteConversation}
        onOpenAdmin={openAdminPage}
        onOpenSettings={() => setSettingsOpen(true)}
        recipeCount={recipeCount}
      />

      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Minimal Header */}
        <header className="h-14 shrink-0 flex items-center justify-between px-4 border-b border-[#E4DDD0] dark:border-[#2F3931] bg-[#FAF7F2]/90 dark:bg-[#121613]/90 backdrop-blur-sm">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-lg text-[#5C6358] dark:text-[#A6B0A2] hover:bg-[#E8E0D1] dark:hover:bg-[#1D241E] cursor-pointer"
              aria-label="Open sidebar"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-[15px] font-semibold text-[#1F241E] dark:text-[#F2EFE8] truncate">
              {activeConversation?.title || 'SmartChef AI'}
            </h1>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {messages.length > 0 && activeConvId && (
              confirmClear ? (
                <div className="flex items-center gap-1.5 mr-1">
                  <button
                    type="button"
                    onClick={handleClearConversation}
                    className="px-2.5 py-1 rounded-lg bg-red-600 text-white text-[12.5px] font-medium hover:bg-red-700 cursor-pointer"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="px-2 py-1 rounded-lg text-[12.5px] text-[#5C6358] dark:text-[#A6B0A2] hover:bg-[#E8E0D1] dark:hover:bg-[#1D241E] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[13px] text-[#5C6358] dark:text-[#A6B0A2] hover:bg-[#E8E0D1] dark:hover:bg-[#1D241E] hover:text-[#1F241E] dark:hover:text-[#F2EFE8] transition-colors cursor-pointer"
                  aria-label="Clear conversation"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Clear</span>
                </button>
              )
            )}
            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              className="p-2 rounded-lg text-[#5C6358] dark:text-[#A6B0A2] hover:bg-[#E8E0D1] dark:hover:bg-[#1D241E] transition-colors cursor-pointer"
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Chat Area */}
        <main className="flex-1 overflow-y-auto chef-scroll">
          {loadingMessages ? (
            <div className="h-full flex items-center justify-center text-[14px] text-[#5C6358] dark:text-[#A6B0A2]">
              Loading conversation...
            </div>
          ) : messages.length === 0 && !isStreaming ? (
            <div className="min-h-full flex flex-col items-center justify-center px-6 py-12 text-center">
              <img
                src={avatarImg}
                alt="SmartChef AI"
                className="w-16 h-16 rounded-full object-cover border border-[#E4DDD0] dark:border-[#2F3931] mb-5"
              />
              <h2 className="font-display text-3xl sm:text-[34px] font-semibold text-[#1F241E] dark:text-[#F2EFE8] tracking-tight">
                Hello! I&apos;m SmartChef AI
              </h2>
              <p className="mt-2.5 max-w-md text-[15px] text-[#5C6358] dark:text-[#A6B0A2] leading-relaxed">
                Ask me anything about the recipes stored in my knowledge database.
              </p>

              <div className="mt-8 flex flex-wrap items-center justify-center gap-2.5 max-w-xl">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => sendMessage(prompt)}
                    className="px-4 py-2.5 rounded-xl bg-[#F2ECE1] dark:bg-[#1D241E] border border-[#E4DDD0] dark:border-[#2F3931] text-[13.5px] text-[#2F362D] dark:text-[#D5DCD2] hover:border-[#1E6B47] dark:hover:border-[#3FA673] hover:text-[#1E6B47] dark:hover:text-[#3FA673] transition-colors cursor-pointer"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 space-y-6">
              {messages.map((msg) => {
                if (msg.role === 'user') {
                  return (
                    <div key={msg.id} className="flex justify-end msg-enter">
                      <div className="max-w-[85%] sm:max-w-[75%] px-4 py-2.5 rounded-2xl rounded-tr-sm bg-[#1E6B47] dark:bg-[#295A42] text-white text-[15px] leading-relaxed whitespace-pre-wrap break-words">
                        {msg.content}
                      </div>
                    </div>
                  );
                }

                const showSources =
                  !msg.isError &&
                  !isRefusalText(msg.content) &&
                  msg.matchedRecipes &&
                  msg.matchedRecipes.length > 0;
                const firstImage = showSources
                  ? msg.matchedRecipes?.find((r) => Boolean(r.imageUrl))
                  : undefined;

                return (
                  <div key={msg.id} className="flex items-start gap-3 msg-enter">
                    <img
                      src={avatarImg}
                      alt="SmartChef AI"
                      className="w-7 h-7 rounded-full object-cover shrink-0 mt-0.5 border border-[#E4DDD0] dark:border-[#2F3931]"
                    />
                    <div className="flex-1 min-w-0 space-y-2.5">
                      {firstImage?.imageUrl && (
                        <img
                          src={firstImage.imageUrl}
                          alt={firstImage.name}
                          className="w-full max-w-sm h-44 rounded-xl object-cover border border-[#E4DDD0] dark:border-[#2F3931]"
                        />
                      )}

                      {msg.isError ? (
                        <div className="text-[14.5px] text-red-700 dark:text-red-400">
                          {msg.content}
                        </div>
                      ) : (
                        <SafeMarkdown content={msg.content} />
                      )}

                      {showSources && (
                        <div className="text-[12px] text-[#6A7165] dark:text-[#8E988B]">
                          From database: {msg.matchedRecipes!.map((r) => r.name).join(' · ')}
                        </div>
                      )}

                      <div className="flex items-center gap-3 pt-0.5">
                        {!msg.isError && (
                          <button
                            type="button"
                            onClick={() => handleCopy(msg.id, msg.content)}
                            className="flex items-center gap-1 text-[12px] text-[#6A7165] dark:text-[#8E988B] hover:text-[#1F241E] dark:hover:text-[#F2EFE8] transition-colors cursor-pointer"
                            aria-label="Copy response"
                          >
                            {copiedId === msg.id ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-[#1E6B47] dark:text-[#3FA673]" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                Copy
                              </>
                            )}
                          </button>
                        )}
                        {msg.isError && (
                          <button
                            type="button"
                            onClick={handleRetryLast}
                            className="flex items-center gap-1 text-[12px] text-[#1E6B47] dark:text-[#3FA673] hover:opacity-80 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Retry
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}

              {isStreaming && (
                <div className="flex items-start gap-3 msg-enter">
                  <img
                    src={avatarImg}
                    alt="SmartChef AI"
                    className="w-7 h-7 rounded-full object-cover shrink-0 mt-0.5 border border-[#E4DDD0] dark:border-[#2F3931]"
                  />
                  <div className="flex-1 min-w-0 pt-1">
                    {streamingText ? (
                      <SafeMarkdown content={streamingText} />
                    ) : (
                      <div className="flex items-center gap-1.5 py-2" aria-label="SmartChef AI is typing">
                        <span className="w-2 h-2 rounded-full bg-[#1E6B47] dark:bg-[#3FA673] typing-dot" />
                        <span className="w-2 h-2 rounded-full bg-[#1E6B47] dark:bg-[#3FA673] typing-dot" />
                        <span className="w-2 h-2 rounded-full bg-[#1E6B47] dark:bg-[#3FA673] typing-dot" />
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div ref={bottomRef} className="h-2" />
            </div>
          )}
        </main>

        {/* Bottom Composer */}
        <footer className="shrink-0 px-4 sm:px-6 pb-4 pt-2 bg-[#FAF7F2] dark:bg-[#121613]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage(input);
            }}
            className="max-w-3xl mx-auto flex items-end gap-2 p-2 pl-4 rounded-2xl bg-white dark:bg-[#1D241E] border border-[#E4DDD0] dark:border-[#2F3931] focus-within:border-[#1E6B47] dark:focus-within:border-[#3FA673] shadow-xs transition-colors"
          >
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  sendMessage(input);
                }
              }}
              placeholder="Ask about a recipe in the database..."
              className="flex-1 max-h-40 py-2 bg-transparent text-[15px] text-[#1F241E] dark:text-[#F2EFE8] placeholder:text-[#7A8175] dark:placeholder:text-[#7D887A] resize-none focus:outline-none leading-snug"
            />
            {isStreaming ? (
              <button
                type="button"
                onClick={handleStop}
                className="shrink-0 w-9 h-9 rounded-xl flex items-center justify-center bg-[#1F241E] dark:bg-[#F2EFE8] text-white dark:text-[#121613] hover:opacity-90 transition-opacity cursor-pointer"
                aria-label="Stop generating"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                className="shrink-0 w-9 h-9 rounded-xl flex items-center justify-center bg-[#1E6B47] hover:bg-[#175438] dark:bg-[#3FA673] dark:hover:bg-[#4DBB84] text-white dark:text-[#0E1712] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                aria-label="Send message"
              >
                <Send className="w-4 h-4" />
              </button>
            )}
          </form>
        </footer>
      </div>

      {user && (
        <>
          <SettingsModal
            open={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            user={user}
            onUserChange={handleUserChange}
            theme={theme}
            onThemeChange={setTheme}
          />
          <AdminRecipesModal
            open={adminOpen}
            mode="page"
            onClose={closeAdminPage}
            onRecipesChanged={setRecipeCount}
            onUserChange={handleUserChange}
          />
        </>
      )}
    </div>
  );
}

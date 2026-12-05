const SUPABASE_URL = "https://rimitxgeaelssuzmkdvh.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_SbX-JYUsjCOhA1Z2bwBUGg_EthUuWmI";

const LANGUAGES = [
  ["en", "English"], ["hi", "Hindi"], ["es", "Spanish"], ["fr", "French"], ["de", "German"],
  ["it", "Italian"], ["pt", "Portuguese"], ["bn", "Bengali"], ["gu", "Gujarati"], ["mr", "Marathi"],
  ["ta", "Tamil"], ["te", "Telugu"], ["kn", "Kannada"], ["ml", "Malayalam"], ["pa", "Punjabi"],
  ["ur", "Urdu"], ["ar", "Arabic"], ["fa", "Persian"], ["ja", "Japanese"], ["ko", "Korean"],
  ["zh", "Chinese"], ["ru", "Russian"], ["tr", "Turkish"], ["nl", "Dutch"], ["pl", "Polish"]
];

const MEDIA_BUCKET = "chat-media";
const PROFILE_BUCKET = "profile-photos";
const MAX_MEDIA_BYTES = 25 * 1024 * 1024;
const CORRECTION_DEBOUNCE_MS = 1000;

const EMOJIS = [
  "😀","😃","😄","😁","😆","😅","😂","🤣","😊","😇",
  "🙂","🙃","😉","😌","😍","🥰","😘","😗","😙","😚",
  "😋","😛","😝","😜","🤪","🤨","🧐","🤓","😎","🤩",
  "🥳","😏","😒","😞","😔","😟","😕","🙁","☹️","😣",
  "😖","😫","😩","🥺","😢","😭","😤","😠","😡","🤬",
  "🤯","😳","🥵","🥶","😱","😨","😰","😥","😓","🤗",
  "🤔","🤭","🤫","🤥","😶","😐","😑","😬","🙄","😯",
  "😦","😧","😮","😲","🥱","😴","🤤","😪","😵","🤐",
  "👋","🤚","🖐️","✋","🖖","👌","🤏","✌️","🤞","🤟",
  "🤘","🤙","👈","👉","👆","👇","☝️","👍","👎","✊",
  "👊","🤛","🤜","👏","🙌","👐","🤲","🙏","💪","🫶",
  "❤️","🧡","💛","💚","💙","💜","🖤","🤍","🤎","💔",
  "❣️","💕","💞","💓","💗","💖","💘","💝","💟","❤️‍🔥",
  "🐶","🐱","🐭","🐹","🐰","🦊","🐻","🐼","🐨","🐯",
  "🦁","🐮","🐷","🐸","🐵","🙈","🙉","🙊","🐔","🐧",
  "🍎","🍊","🍋","🍉","🍇","🍓","🍒","🍑","🥭","🍍",
  "🍌","🥝","🍅","🥑","🌽","🥕","🍔","🍕","🌭","🍟",
  "🔥","✨","⭐","🌟","💫","⚡","💯","✅","❌","❗",
  "🎉","🎊","🥳","🎆","🎇","🎁","🎈","🏆","👀","💀"
];

const PAGE_SIZE = 60;
const MAX_TEXT = 3000;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const mobileLayout = matchMedia("(max-width: 720px)");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const easeOut = "cubic-bezier(0.2, 0.75, 0.25, 1)";

const state = {
  client: null,
  account: null,
  thread: null,
  inboxRequest: 0,
  inboxTimer: null,
  inbox: [],
  drafts: new Map(),
  outbox: new Map(),
  correctionVersion: 0,
  correctionTimer: null,
  usernameVersion: 0,
  photoPreviews: new Map(),
};

const $ = (id) => document.getElementById(id);
const hide = (id, hidden = true) => $(id).classList.toggle("hidden", hidden);
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"]/g, char => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[char]
));
const languageName = (code) => LANGUAGES.find(([id]) => id === code)?.[1] || code || "Unknown";
const handle = (profile) => profile?.username ? `@${profile.username}` : profile?.full_name || "Unknown user";
const errorMessage = (error) => error?.message || error?.error_description || "Something went wrong.";
const dayLabel = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const timeLabel = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const fullDateLabel = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const owns = (message) => message.sender_id === state.account?.id;

function messageText(message) {
  if (!message) return "";
  if (!owns(message) && state.account?.profile) {
    const target = state.account.profile.language;
    if (message.target_language === target && message.translated_text) return message.translated_text;
    const recovered = state.account.translations.get(`${message.id}:${target}`);
    if (recovered?.text) return recovered.text;
  }
  return message.original_text || "";
}

function snippet(message) {
  const text = messageText(message);
  const attachment = { image: "Photo", video: "Video", audio: "Audio" }[message?.message_type];
  return attachment ? [attachment, text].filter(Boolean).join(" · ") : text;
}

function preference(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch {
    // The app still works when browser storage is unavailable.
  }
}

function setTheme(dark) {
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  $("theme-toggle").setAttribute("aria-checked", String(dark));
}

function show(view) {
  for (const id of ["auth-view", "setup-view", "chat-view"]) hide(id, id !== view);
}

function status(id, text = "", isError = false) {
  $(id).textContent = text;
  $(id).classList.toggle("error-text", isError);
  if (["auth-error", "setup-error", "settings-result"].includes(id)) hide(id, !text);
}

function httpUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

function avatar(profile) {
  const url = httpUrl(profile?.profile_photo_url) || httpUrl(profile?.avatar_url);
  const letters = (profile?.full_name || profile?.username || profile?.email || "?").trim()
    .split(/\s+/).slice(0, 2).map(word => [...word][0]).join("").toUpperCase();
  return url ? `<img src="${escapeHtml(url)}" alt="" referrerpolicy="no-referrer">` : escapeHtml(letters || "?");
}

function slug(value) {
  return value.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 20);
}

async function lookupProfile(name) {
  const { data, error } = await state.client.rpc("find_chat_profile", { handle: name }).maybeSingle();
  if (error) throw error;
  return data;
}

function resetAccount() {
  stopPronunciation();
  readingObserver?.disconnect();
  clearTimeout(state.inboxTimer);
  clearTimeout(state.thread?.refreshTimer);
  const old = state.account;
  state.account = null;
  if (old?.channel) void state.client.removeChannel(old.channel);
  state.thread = null;
  state.inbox = [];
  state.drafts.clear();
  state.outbox.clear();
  $("draft-preview").hidden = true;
  $("preview-text").textContent = "";
  state.usernameVersion++;
  clearCorrection();
  for (const id of state.photoPreviews.keys()) clearPhotoPreview(id);
  for (const id of ["friend-handle", "message-input", "settings-photo-input", "setup-photo-input", "media-input"]) {
    $(id).value = "";
  }
  for (const id of ["friend-result", "send-status", "setup-error", "settings-result"]) status(id);
  for (const id of ["conversation-list", "message-rows", "attachment-list", "reply-preview-text", "correction-text", "chat-title", "chat-head-avatar"]) {
    $(id).replaceChildren();
  }
  delete $("chat-head-avatar").dataset.content;
  $("settings-modal").close();
  hideContextMenu();
  showInbox(false);
  hide("active-chat");
  hide("empty-chat", false);
}

async function syncSession(session) {
  if (!session) {
    resetAccount();
    $("google-sign-in").disabled = false;
    show("auth-view");
    return;
  }
  if (state.account?.id === session.user.id) return;
  resetAccount();
  const account = { id: session.user.id, user: session.user, profile: null, translations: new Map(),
    readingRequests: 0, bilingual: preference(`lc-bilingual:${session.user.id}`) === "true" };
  state.account = account;
  try {
    const { data, error } = await state.client.from("profiles").select("*").eq("id", account.id).maybeSingle();
    if (state.account !== account) return;
    if (error) throw error;
    if (data?.username) {
      enterChat(account, data);
      return;
    }
    const { user } = account;
    const name = user.user_metadata?.full_name || user.email?.split("@")[0] || "User";
    $("setup-view").dataset.defaultName = name;
    $("language-select").value = data?.language || "en";
    $("setup-photo-preview").innerHTML = avatar(data || { full_name: name });
    $("username-input").value = "";
    status("username-status");
    show("setup-view");
    const version = ++state.usernameVersion;
    const base = (slug(name) || "user").padEnd(3, "_");
    let suggested = base;
    for (let attempt = 0; attempt < 5; attempt++) {
      if (!await lookupProfile(`@${suggested}`)) break;
      suggested = `${base.slice(0, 16)}${crypto.getRandomValues(new Uint16Array(1))[0] % 9000 + 1000}`;
    }
    if (state.account === account && version === state.usernameVersion) {
      $("username-input").value = suggested;
      checkUsername();
    }
  } catch (error) {
    if (state.account !== account) return;
    if (!$("setup-view").classList.contains("hidden")) {
      status("username-status", "Availability check failed. You can still save a username.", true);
      return;
    }
    state.account = null;
    $("google-sign-in").disabled = false;
    status("auth-error", errorMessage(error), true);
    show("auth-view");
  }
}

async function checkUsername() {
  const version = ++state.usernameVersion;
  const input = $("username-input");
  input.value = slug(input.value);
  const username = input.value;
  const account = state.account;
  if (username.length < 3) {
    status("username-status", "Use 3–20 letters, numbers, or underscores.", true);
    return;
  }
  status("username-status", "Checking availability…");
  try {
    const found = await lookupProfile(`@${username}`);
    if (version !== state.usernameVersion || account !== state.account) return;
    status("username-status", found ? "That username is taken." : "Username available.", Boolean(found));
  } catch {
    if (version === state.usernameVersion && account === state.account) {
      status("username-status", "Could not check availability. Try saving your profile.", true);
    }
  }
}

function extension(file) {
  return /\.([a-z0-9]{1,10})$/i.exec(file.name)?.[1]?.toLowerCase() || "bin";
}

function validatePhoto(file) {
  if (!file.type.startsWith("image/") || !file.size) throw new Error("Choose a valid image file.");
  if (file.size > MAX_PHOTO_BYTES) throw new Error("Choose a profile photo under 5 MB.");
}

function clearPhotoPreview(id) {
  const url = state.photoPreviews.get(id);
  if (url) URL.revokeObjectURL(url);
  state.photoPreviews.delete(id);
}

function previewPhoto(prefix, resultId) {
  const input = $(`${prefix}-photo-input`);
  const file = input.files[0];
  if (!file) return;
  try {
    validatePhoto(file);
    const id = `${prefix}-photo-preview`;
    clearPhotoPreview(id);
    const url = URL.createObjectURL(file);
    state.photoPreviews.set(id, url);
    $(id).innerHTML = `<img src="${url}" alt="">`;
    status(resultId);
  } catch (error) {
    input.value = "";
    const id = `${prefix}-photo-preview`;
    clearPhotoPreview(id);
    $(id).innerHTML = avatar(state.account.profile || { full_name: $("setup-view").dataset.defaultName });
    status(resultId, errorMessage(error), true);
  }
}

async function uploadPhoto(file, account) {
  validatePhoto(file);
  const path = `${account.id}/${crypto.randomUUID()}.${extension(file)}`;
  const bucket = state.client.storage.from(PROFILE_BUCKET);
  const { error } = await bucket.upload(path, file, { contentType: file.type });
  if (error) throw error;
  return bucket.getPublicUrl(path).data.publicUrl;
}

async function saveProfile(event) {
  event.preventDefault();
  const account = state.account;
  const button = $("save-profile");
  if (!account || button.disabled) return;
  status("setup-error");
  button.disabled = true;
  try {
    const username = slug($("username-input").value);
    if (username.length < 3) throw new Error("Use at least 3 characters for your username.");
    const profile = {
      id: account.id,
      email: account.user.email.toLowerCase(),
      username,
      full_name: $("setup-view").dataset.defaultName,
      avatar_url: account.user.user_metadata?.avatar_url || null,
      language: $("language-select").value,
    };
    const file = $("setup-photo-input").files[0];
    if (file) profile.profile_photo_url = await uploadPhoto(file, account);
    if (state.account !== account) return;
    const { data, error } = await state.client.from("profiles").upsert(profile).select().single();
    if (error) throw error;
    if (state.account !== account) return;
    clearPhotoPreview("setup-photo-preview");
    $("setup-photo-input").value = "";
    enterChat(account, data);
  } catch (error) {
    if (state.account === account) status("setup-error", error.code === "23505" ? "That username is already taken." : errorMessage(error), true);
  } finally {
    button.disabled = false;
  }
}

async function signIn() {
  const button = $("google-sign-in");
  button.disabled = true;
  status("auth-error");
  try {
    const { error } = await state.client.auth.signInWithOAuth({
      provider: "google", options: { redirectTo: location.origin + location.pathname },
    });
    if (error) throw error;
  } catch (error) {
    status("auth-error", errorMessage(error), true);
    button.disabled = false;
  }
}

async function signOut(event) {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const { error } = await state.client.auth.signOut({ scope: "local" });
    if (error) throw error;
    void syncSession(null);
  } catch (error) {
    const target = state.account?.profile ? "friend-result" : "setup-error";
    status(target, errorMessage(error), true);
  } finally {
    button.disabled = false;
  }
}

function enterChat(account, profile) {
  account.profile = profile;
  updateAccountLabel();
  show("chat-view");
  status("inbox-state", "Loading conversations…");
  void loadInbox();
  subscribe(account);
}

function updateAccountLabel() {
  const { profile } = state.account;
  $("my-language-label").textContent = `${handle(profile)} · ${languageName(profile.language)}`;
}

async function startChat(event) {
  event.preventDefault();
  const account = state.account;
  const button = $("start-chat");
  if (button.disabled || !account) return;
  const input = $("friend-handle");
  const query = input.value.trim();
  if (!query) return;
  button.disabled = true;
  status("friend-result", "Finding account…");
  try {
    const friend = await lookupProfile(query);
    if (state.account !== account) return;
    if (!friend?.username) throw new Error("No account found. Check the username or email.");
    if (friend.id === account.id) throw new Error("Enter another person's username or email.");
    const { data: id, error } = await state.client.rpc("start_direct_chat", { friend_id: friend.id });
    if (error) throw error;
    if (state.account !== account) return;
    input.value = "";
    status("friend-result");
    openThread({ id, friend });
    if (mobileLayout.matches) $("chat-title").focus();
    void loadInbox();
  } catch (error) {
    if (state.account === account) status("friend-result", errorMessage(error), true);
  } finally {
    button.disabled = false;
  }
}

async function loadInbox() {
  const account = state.account;
  const request = ++state.inboxRequest;
  let conversations = [];
  try {
    const { data, error } = await state.client.rpc("list_direct_chats");
    if (error) throw error;
    conversations = data || [];
  } catch (error) {
    if (state.account === account && request === state.inboxRequest) {
      status("inbox-state", `Could not load conversations. ${errorMessage(error)}`, true);
    }
    return;
  }
  if (state.account !== account || request !== state.inboxRequest) return;
  state.inbox = conversations;
  status("inbox-state", conversations.length ? "" : "No conversations yet.");
  renderInbox();
  const active = conversations.find(chat => chat.id === state.thread?.id);
  if (active) {
    state.thread.friend = active.friend;
    renderChatHeader();
  }
}

function scheduleInbox() {
  clearTimeout(state.inboxTimer);
  state.inboxTimer = setTimeout(loadInbox, 160);
}

function renderInbox() {
  const focused = document.activeElement?.closest(".conversation-item")?.dataset.chatId;
  $("conversation-list").innerHTML = state.inbox.map(chat => {
    const last = chat.last_message;
    const active = chat.id === state.thread?.id;
    return `<button type="button" class="conversation-item${active ? " active" : ""}" data-chat-id="${chat.id}"${active ? ' aria-current="true"' : ""}>
      <span class="avatar">${avatar(chat.friend)}</span>
      <span class="conversation-main">
        <span class="conversation-name"><strong>${escapeHtml(handle(chat.friend))}</strong>
        ${last ? `<time datetime="${escapeHtml(last.created_at)}">${timeLabel.format(new Date(last.created_at))}</time>` : ""}</span>
        <span class="preview">${escapeHtml(snippet(last) || "No messages yet")}</span>
      </span>
    </button>`;
  }).join("");
  if (focused) {
    [...$("conversation-list").children].find(row => row.dataset.chatId === focused)?.focus({ preventScroll: true });
  }
}

function animatePanel(panel, offset, duration) {
  for (const animation of panel.getAnimations()) animation.cancel();
  if (reducedMotion.matches) return;
  panel.animate([
    { opacity: 0.55, transform: offset },
    { opacity: 1, transform: "none" },
  ], { duration, easing: easeOut });
}

function showInbox(focus = true) {
  stopPronunciation();
  const wasOpen = $("chat-view").classList.contains("thread-open");
  setEmojiPicker(false);
  $("chat-view").classList.remove("thread-open");
  if (focus && wasOpen && mobileLayout.matches) {
    animatePanel($("chat-view").querySelector(".sidebar"), "translateX(-24px)", 220);
  }
  if (focus) ($("conversation-list").querySelector('[aria-current="true"]') || $("friend-handle")).focus();
}

function renderChatHeader() {
  const { friend } = state.thread;
  $("chat-title").textContent = handle(friend);
  $("chat-subtitle").textContent = `Prefers ${languageName(friend.language)}`;
  const source = state.account.profile.language;
  $("language-route").textContent = source === friend.language ? languageName(source) : `${languageName(source)} ⇄ ${languageName(friend.language)}`;
  $("bilingual-view").setAttribute("aria-pressed", String(state.account.bilingual));
  renderPreview();
  const content = avatar(friend);
  if ($("chat-head-avatar").dataset.content !== content) {
    $("chat-head-avatar").innerHTML = content;
    $("chat-head-avatar").dataset.content = content;
  }
}

function openThread(chat) {
  const wasOpen = $("chat-view").classList.contains("thread-open");
  $("chat-view").classList.add("thread-open");
  if (state.thread?.id === chat.id) {
    translateVisibleRows();
    if (!wasOpen && mobileLayout.matches) animatePanel($("active-chat"), "translateX(28px)", 240);
    markRead();
    return;
  }
  clearTimeout(state.thread?.refreshTimer);
  stopPronunciation();
  readingObserver?.disconnect();
  const thread = {
    id: chat.id, friend: chat.friend, messages: new Map(), cursor: null, hasOlder: false,
    request: 0, olderLoading: false, ready: false, selecting: false, selected: new Set(),
    revisions: new Map(), revision: 0, readInFlight: false, refreshTimer: null, visibleRows: new Set(),
  };
  state.thread = thread;
  hide("empty-chat");
  hide("active-chat", false);
  animatePanel($("active-chat"), mobileLayout.matches ? "translateX(28px)" : "translateY(5px)", mobileLayout.matches ? 240 : 170);
  $("message-rows").replaceChildren();
  hide("older-messages");
  hide("latest-message");
  hideContextMenu();
  renderChatHeader();
  renderInbox();
  renderComposer();
  void loadLatest(thread);
}

const compareMessages = (a, b) => {
  // Postgres timestamps can have microseconds. Normalize the fractional part
  // without rounding to JavaScript Date's millisecond precision.
  const timestamp = (value) => value.replace(/(?:\.(\d+))?(?:\+00:00|Z)$/, (_, fraction = "") => (
    `.${fraction.padEnd(6, "0")}Z`
  ));
  return timestamp(a.created_at).localeCompare(timestamp(b.created_at)) || a.id.localeCompare(b.id);
};

function history(id) {
  return state.client.from("messages").select("*").eq("conversation_id", id)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(PAGE_SIZE);
}

function updateMessage(thread, message, id = message.id) {
  thread.revisions.set(id, ++thread.revision);
  if (message) thread.messages.set(id, message);
  else thread.messages.delete(id);
}

async function loadLatest(thread) {
  const request = ++thread.request;
  const revision = thread.revision;
  if (!thread.ready) status("history-state", "Loading messages…");
  try {
    const { data, error } = await history(thread.id);
    if (error) throw error;
    if (state.thread !== thread || thread.request !== request) return;
    const oldest = data.at(-1);
    const fetched = new Set(data.map(message => message.id));
    for (const [id, message] of thread.messages) {
      const inWindow = data.length < PAGE_SIZE || compareMessages(message, oldest) >= 0;
      if (inWindow && !fetched.has(id) && !(thread.revisions.get(id) > revision)) thread.messages.delete(id);
    }
    for (const message of data) {
      if (!(thread.revisions.get(message.id) > revision)) thread.messages.set(message.id, message);
    }
    if (!thread.ready) {
      thread.cursor = oldest;
      thread.hasOlder = data.length === PAGE_SIZE;
    }
    const firstLoad = !thread.ready;
    thread.ready = true;
    renderMessages({ follow: firstLoad });
    markRead();
  } catch (error) {
    if (state.thread !== thread || request !== thread.request) return;
    status("history-state", "Could not load messages. Use Refresh to try again.", true);
    console.error("Message history request failed", error);
  }
}

async function loadOlder() {
  const thread = state.thread;
  if (!thread?.hasOlder || thread.olderLoading) return;
  thread.olderLoading = true;
  const button = $("older-messages");
  button.disabled = true;
  button.textContent = "Loading…";
  const revision = thread.revision;
  try {
    const { id, created_at: date } = thread.cursor;
    const { data, error } = await history(thread.id).or(`created_at.lt.${date},and(created_at.eq.${date},id.lt.${id})`);
    if (error) throw error;
    if (state.thread !== thread) return;
    for (const message of data) {
      if (!(thread.revisions.get(message.id) > revision)) thread.messages.set(message.id, message);
    }
    thread.cursor = data.at(-1) || thread.cursor;
    thread.hasOlder = data.length === PAGE_SIZE;
    renderMessages({ prepend: true });
  } catch {
    if (state.thread === thread) status("history-state", "Could not load older messages. Please try again.", true);
  } finally {
    thread.olderLoading = false;
    if (state.thread === thread) updateHistoryButton();
  }
}

function updateHistoryButton() {
  const thread = state.thread;
  hide("older-messages", !thread?.hasOlder);
  $("older-messages").disabled = Boolean(thread?.olderLoading);
  $("older-messages").textContent = thread?.olderLoading ? "Loading…" : "Load earlier messages";
}

function scheduleThreadRefresh(thread) {
  clearTimeout(thread.refreshTimer);
  thread.refreshTimer = setTimeout(() => {
    if (state.thread === thread) void loadLatest(thread);
  }, 180);
}

function subscribe(account) {
  const client = state.client;
  const live = (event, table) => ({ event, table, schema: "public" });
  account.channel = client.channel(`inbox-${account.id}`)
    .on("postgres_changes", { ...live("INSERT", "conversation_members"), filter: `user_id=eq.${account.id}` }, () => {
      if (account === state.account) scheduleInbox();
    })
    .on("postgres_changes", live("INSERT", "messages"), ({ new: message }) => {
      if (account !== state.account) return;
      const thread = state.thread;
      if (thread?.id === message.conversation_id) {
        updateMessage(thread, message);
        renderMessages({ animateArrival: true });
        markRead();
      }
      scheduleInbox();
    })
    .on("postgres_changes", live("UPDATE", "messages"), ({ new: message }) => {
      const thread = state.thread;
      if (account !== state.account || thread?.id !== message.conversation_id) return;
      if (!thread.messages.has(message.id) && thread.ready && !thread.olderLoading) return;
      updateMessage(thread, message);
      renderMessages();
    })
    .on("postgres_changes", live("UPDATE", "conversations"), ({ new: chat }) => {
      if (account !== state.account || !chat.last_deleted_message_id) return;
      const thread = state.thread;
      if (thread?.id === chat.id) {
        removeMessage(thread, chat.last_deleted_message_id);
        scheduleThreadRefresh(thread);
      }
      scheduleInbox();
    })
    .subscribe(connection => {
      if (account !== state.account) return;
      const connected = connection === "SUBSCRIBED";
      $("connection-state").dataset.state = connected ? "live" : "offline";
      $("connection-state").textContent = connected ? "Live" : "Reconnecting…";
      hide("connection-notice", connected);
      if (connected) {
        scheduleInbox();
        if (state.thread) scheduleThreadRefresh(state.thread);
      }
    });
  $("connection-state").dataset.state = "connecting";
  $("connection-state").textContent = "Connecting…";
  hide("connection-notice");
}

function removeMessage(thread, id) {
  updateMessage(thread, null, id);
  thread.selected.delete(id);
  const draft = state.drafts.get(thread.id);
  if (draft?.reply?.id === id) {
    draft.reply = null;
    renderReply();
  }
  renderMessages();
}

function nearBottom() {
  const list = $("message-list");
  return list.scrollHeight - list.scrollTop - list.clientHeight < 80;
}

function scrollToLatest(smooth = false) {
  const list = $("message-list");
  list.scrollTo({ top: list.scrollHeight, behavior: smooth && !reducedMotion.matches ? "smooth" : "instant" });
  hide("latest-message");
  markRead();
}

function markRead() {
  const thread = state.thread;
  if (!thread?.ready || thread.readInFlight || document.hidden || !nearBottom()
      || !$("chat-view").classList.contains("thread-open")) return;
  const ids = [...thread.messages.values()].filter(message => !owns(message) && !message.read_at).map(message => message.id);
  if (!ids.length) return;
  thread.readInFlight = true;
  void state.client.rpc("read_chat_messages", { chat_id: thread.id, message_ids: ids }).then(({ error }) => {
    if (state.thread !== thread) return;
    thread.readInFlight = false;
    if (error) return;
    for (const id of ids) {
      const message = thread.messages.get(id);
      if (message && !message.read_at) updateMessage(thread, { ...message, read_at: new Date().toISOString() });
    }
    markRead();
  }, () => { thread.readInFlight = false; });
}

function needsTranslation(message, target) {
  return !owns(message) && Boolean(message.original_text && message.original_language)
    && message.original_language !== target && !(message.target_language === target && message.translated_text);
}

let readingObserver;
let localVoices = [];
let pronunciation = null;

function voiceFor(language) {
  return localVoices.find(voice => voice.lang.toLowerCase().split(/[-_]/)[0] === language);
}

function stopPronunciation() {
  if (!pronunciation) return;
  const { button } = pronunciation;
  pronunciation = null;
  window.speechSynthesis.cancel();
  button.textContent = "Listen";
}

function playPronunciation(button, message) {
  const wasPlaying = pronunciation?.button === button;
  stopPronunciation();
  if (wasPlaying) return;
  const { otherText, otherLang } = translationLabels(message);
  const voice = voiceFor(otherLang);
  if (!voice || !otherText) return;
  const speech = new SpeechSynthesisUtterance(otherText);
  speech.voice = voice;
  speech.lang = voice.lang;
  pronunciation = { button, speech };
  button.textContent = "Stop";
  speech.onend = speech.onerror = () => {
    if (pronunciation?.speech !== speech) return;
    pronunciation = null;
    button.textContent = "Listen";
  };
  window.speechSynthesis.speak(speech);
}

function translateVisibleRows() {
  const { thread, account } = state;
  if (!thread || !account || document.hidden || (mobileLayout.matches && !$("chat-view").classList.contains("thread-open"))) return;
  const target = account.profile.language;
  for (const id of thread.visibleRows) {
    if (account.readingRequests >= 2) break;
    const message = thread.messages.get(id);
    const key = `${id}:${target}`;
    if (!message || !needsTranslation(message, target) || account.translations.has(key)) continue;
    account.translations.set(key, { pending: true });
    account.readingRequests++;
    void requestTranslation(message.original_text, message.original_language, target)
      .then(text => account.translations.set(key, { text }))
      .catch(() => account.translations.set(key, { failed: true }))
      .finally(() => {
        account.readingRequests--;
        if (account !== state.account) return;
        if (state.thread?.id === message.conversation_id && target === account.profile.language) {
          renderMessages();
          renderReply();
          renderInbox();
        }
        translateVisibleRows();
      });
  }
}

function translationLabels(message) {
  if (!message.original_text) return {};
  const mine = owns(message);
  const target = mine ? message.target_language : state.account.profile.language;
  const recovered = state.account.translations.get(`${message.id}:${target}`);
  const translation = (target === message.target_language && message.translated_text) || recovered?.text;
  if (translation && message.original_language !== target) {
    return { otherText: mine ? translation : message.original_text, otherLang: mine ? target : message.original_language,
      summary: mine ? `Sent translation · ${languageName(target)}` : "Original text",
      note: mine ? "" : `Translated to ${languageName(target)}` };
  }
  if (needsTranslation(message, target)) {
    return recovered?.failed ? { note: "Original shown", retry: true } : { note: `Translating to ${languageName(target)}…` };
  }
  return {};
}

function mediaMarkup(message) {
  if (message.pending && message.fileName) {
    return `<div class="attachment-name">${escapeHtml(message.fileName)}</div>`;
  }
  const url = escapeHtml(httpUrl(message.media_url));
  if (!url) return "";
  if (message.message_type === "video") return `<video class="bubble-media" src="${url}" controls playsinline preload="metadata"></video>`;
  if (message.message_type === "audio") return `<audio class="bubble-audio" src="${url}" controls preload="none"></audio>`;
  return `<a href="${url}" target="_blank" rel="noopener noreferrer" class="photo-link" aria-label="Open shared photo"><img class="bubble-media" src="${url}" alt="Shared photo" loading="lazy" decoding="async"></a>`;
}

function renderMessages({ follow = false, prepend = false, animateArrival = false } = {}) {
  const thread = state.thread;
  if (!thread) return;
  const list = $("message-list");
  const rows = $("message-rows");
  const atBottom = nearBottom();
  const height = list.scrollHeight;
  const messages = [...thread.messages.values()];
  const job = state.outbox.get(thread.id);
  if (job) messages.push(...job.parts.filter(part => !part.saved && !thread.messages.has(part.message.id))
    .map(part => ({ ...part.message, pending: true, fileName: part.file?.name, failed: part === job.failed })));
  messages.sort(compareMessages);

  const existing = new Map([...rows.children].map(row => [row.dataset.msgId, row]));
  let next = rows.firstElementChild;
  let appended = false;
  for (const [index, message] of messages.entries()) {
    const previous = messages[index - 1];
    const row = existing.get(message.id) || document.createElement("article");
    const arriving = !row.isConnected;
    if (arriving && !next) appended = true;
    existing.delete(message.id);
    updateMessageRow(row, message, previous, thread);
    if (row !== next) rows.insertBefore(row, next);
    if (arriving) readingObserver.observe(row);
    if (arriving && animateArrival && (follow || atBottom) && !reducedMotion.matches) {
      // Animate the stable row so delivery receipts never replay the entry.
      row.animate([
        { opacity: 0.45, transform: `translate(${owns(message) ? 8 : -8}px, 8px)` },
        { opacity: 1, transform: "none" },
      ], { duration: 210, easing: easeOut });
    }
    next = row.nextElementSibling;
  }
  for (const row of existing.values()) {
    if (pronunciation && row.contains(pronunciation.button)) stopPronunciation();
    readingObserver.unobserve(row);
    thread.visibleRows.delete(row.dataset.msgId);
    row.remove();
  }

  if (thread.ready) status("history-state", messages.length ? "" : "No messages here yet. Say hello!");
  updateHistoryButton();
  hide("select-toolbar", !thread.selecting);
  $("select-mode-btn").setAttribute("aria-pressed", String(thread.selecting));
  $("select-count").textContent = `${thread.selected.size} selected`;
  $("delete-selected").disabled = !thread.selected.size;

  if (prepend) list.scrollTop += list.scrollHeight - height;
  else if (follow || atBottom) scrollToLatest();
  else if (appended) hide("latest-message", false);
}

function updateMessageRow(row, message, previous, thread) {
  const mine = owns(message);
  const selectable = thread.selecting && mine && !message.pending;
  const selected = thread.selected.has(message.id);
  const reply = thread.messages.get(message.reply_to_id);
  const date = new Date(message.created_at);
  const day = date.toDateString() !== new Date(previous?.created_at).toDateString()
    ? dayLabel.format(date) : "";
  const { note, retry, otherText, otherLang, summary } = translationLabels(message);
  const alternate = otherText ? `<div class="original-text" lang="${escapeHtml(otherLang)}" dir="auto">${escapeHtml(otherText)}</div>` : "";
  const text = messageText(message);
  const quote = reply ? (snippet(reply) || "Message").slice(0, 100) : "";
  const markup = `${day ? `<div class="day-divider">${escapeHtml(day)}</div>` : ""}
    <div class="message-content">
      <button type="button" class="select-check${selectable ? "" : " hidden"}" data-action="select" aria-label="Select message" aria-pressed="${selected}">${selected ? "✓" : ""}</button>
      <div class="bubble">
        ${message.reply_to_id ? (reply ? `<button type="button" class="reply-quote" data-action="jump" data-target="${reply.id}">${escapeHtml(quote)}</button>` : '<div class="reply-quote unavailable">Earlier message</div>') : ""}
        ${mediaMarkup(message)}
        ${text ? `<div class="bubble-text" dir="auto">${escapeHtml(text)}</div>` : ""}
        ${note ? `<div class="translation-note">${escapeHtml(note)}${retry ? '<button type="button" class="translation-retry" data-action="translate">Retry translation</button>' : ""}</div>` : ""}
        ${alternate ? (state.account.bilingual
          ? `<div class="parallel-text"><strong class="translation-note">${escapeHtml(languageName(otherLang))}</strong>
              ${voiceFor(otherLang) ? '<button type="button" class="listen-button" data-action="listen">Listen</button>' : ""}${alternate}</div>`
          : `<details class="original"><summary>${escapeHtml(summary)}</summary>${alternate}</details>`) : ""}
        <div class="message-footer"><div class="message-meta"><time datetime="${escapeHtml(message.created_at)}" title="${escapeHtml(fullDateLabel.format(date))}">${timeLabel.format(date)}</time>
          <span class="message-delivery"></span>
        </div>
        ${message.pending ? "" : `<div class="bubble-actions${thread.selecting ? " hidden" : ""}">
          <button type="button" class="bubble-action-btn" data-action="reply" aria-label="Reply to message" title="Reply">↶</button>
          ${mine ? '<button type="button" class="bubble-action-btn" data-action="delete" aria-label="Delete message" title="Delete">×</button>' : ""}
        </div>`}
        </div>
      </div>
    </div>`;
  row.className = `message-row${mine ? " mine" : ""}${selected ? " selected" : ""}`;
  row.dataset.msgId = message.id;
  if (row.renderedMarkup !== markup) {
    if (pronunciation && row.contains(pronunciation.button)) stopPronunciation();
    const originalOpen = row.querySelector(".original")?.open;
    // Keep the actual media node so receipt updates and selection don't restart playback.
    const media = row.querySelector("video, audio");
    row.innerHTML = markup;
    const replacement = row.querySelector("video, audio");
    if (media && replacement?.src === media.src) replacement.replaceWith(media);
    if (originalOpen && row.querySelector(".original")) row.querySelector(".original").open = true;
    row.renderedMarkup = markup;
  }
  const delivery = row.querySelector(".message-delivery");
  const label = message.pending ? (message.failed ? "Send failed" : "Sending…") : mine && message.read_at ? "Seen" : "";
  if (delivery.textContent !== label) delivery.textContent = label;
  delivery.classList.toggle("failed", Boolean(message.failed));
}

function messageAction(event) {
  const action = event.target.closest("[data-action]");
  const thread = state.thread;
  if (!action || !thread) return;
  const message = thread.messages.get(action.closest("[data-msg-id]").dataset.msgId);
  if (!message) return;
  switch (action.dataset.action) {
    case "listen": playPronunciation(action, message); break;
    case "translate":
      state.account.translations.delete(`${message.id}:${state.account.profile.language}`);
      thread.visibleRows.add(message.id);
      translateVisibleRows();
      renderMessages();
      break;
    case "reply": setReply(message); break;
    case "delete": void deleteMessages([message.id]); break;
    case "jump": {
      const target = [...$("message-rows").children].find(row => row.dataset.msgId === action.dataset.target);
      target?.scrollIntoView({ block: "center", behavior: reducedMotion.matches ? "auto" : "smooth" });
      target?.classList.add("highlight");
      if (target) setTimeout(() => target.classList.remove("highlight"), 1400);
      break;
    }
    case "select":
      if (thread.selected.has(message.id)) thread.selected.delete(message.id);
      else thread.selected.add(message.id);
      renderMessages();
      [...$("message-rows").children].find(row => row.dataset.msgId === message.id)
        ?.querySelector('[data-action="select"]').focus({ preventScroll: true });
      break;
  }
}

function setSelection(on) {
  const thread = state.thread;
  if (!thread) return;
  thread.selecting = on;
  if (!on) thread.selected.clear();
  renderMessages();
}

async function deleteMessages(ids) {
  const thread = state.thread;
  if (!ids.length || !thread || thread.deleting) return;
  if (!window.confirm(ids.length === 1 ? "Delete this message for everyone?" : `Delete ${ids.length} messages for everyone?`)) return;
  thread.deleting = true;
  try {
    const { data, error } = await state.client.from("messages").delete().eq("conversation_id", thread.id).in("id", ids).select("id");
    if (error) throw error;
    if (state.thread === thread) {
      for (const { id } of data) removeMessage(thread, id);
      setSelection(false);
    }
    scheduleInbox();
  } catch (error) {
    if (state.thread === thread) status("send-status", `Could not delete messages. ${errorMessage(error)}`, true);
  } finally {
    thread.deleting = false;
  }
}

let contextMessage = null;

function hideContextMenu() {
  contextMessage = null;
  hide("context-menu");
}

function showContextMenu(event) {
  const thread = state.thread;
  const row = event.target.closest("[data-msg-id]");
  const message = thread?.messages.get(row?.dataset.msgId);
  if (!message || thread.selecting || event.target.closest("a, video, audio, button, summary")) return;
  event.preventDefault();
  contextMessage = message;
  hide("ctx-delete", !owns(message));
  const menu = $("context-menu");
  hide("context-menu", false);
  menu.style.left = `${Math.max(4, Math.min(event.clientX, innerWidth - menu.offsetWidth - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(event.clientY, innerHeight - menu.offsetHeight - 4))}px`;
}

function currentDraft() {
  const id = state.thread.id;
  if (!state.drafts.has(id)) state.drafts.set(id, { text: "", reply: null, files: [] });
  return state.drafts.get(id);
}

function renderReply() {
  const reply = state.thread && currentDraft().reply;
  hide("reply-preview-bar", !reply);
  $("reply-preview-text").textContent = reply ? snippet(reply) || "Message" : "";
}

function setReply(message) {
  const draft = currentDraft();
  draft.reply = message;
  renderReply();
  if (message) $("message-input").focus();
}

function renderAttachments() {
  const files = currentDraft().files;
  hide("attachment-list", !files.length);
  $("attachment-list").innerHTML = files.map((file, index) => `
    <div class="attachment-chip"><span>${escapeHtml(file.name)}</span><button type="button" data-index="${index}" aria-label="Remove ${escapeHtml(file.name)}">×</button></div>`
  ).join("");
}

function updateComposerButtons() {
  const { text, files } = currentDraft();
  const job = state.outbox.get(state.thread.id);
  $("send-message").disabled = Boolean(job) || (!text.trim() && !files.length);
  hide("failed-send", !job?.failed);
}

function renderComposer() {
  $("message-input").value = currentDraft().text;
  renderPreview();
  clearCorrection();
  setEmojiPicker(false);
  status("send-status", state.outbox.get(state.thread.id)?.notice || "", Boolean(state.outbox.get(state.thread.id)?.failed));
  renderReply();
  renderAttachments();
  updateComposerButtons();
  autoResize();
}

function stageFiles(event) {
  if (!state.thread) return;
  const draft = currentDraft();
  const rejected = [];
  for (const file of event.target.files) {
    if (!/^(image|video|audio)\//.test(file.type) || !file.size || file.size > MAX_MEDIA_BYTES) rejected.push(file.name);
    else draft.files.push(file);
  }
  event.target.value = "";
  status("send-status", rejected.length ? `Could not attach ${rejected.join(", ")}. Choose photos, video, or audio up to 25 MB each.` : "", Boolean(rejected.length));
  renderAttachments();
  updateComposerButtons();
}

function autoResize() {
  const input = $("message-input");
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 132)}px`;
}

function correctionEnabled() {
  return preference(`lc-writing-assistance:${state.account?.id}`) === "true";
}

function clearCorrection() {
  state.correctionVersion++;
  clearTimeout(state.correctionTimer);
  hide("correction-bar");
  $("correction-text").textContent = "";
}

async function languageRequest(text, sourceLanguage, targetLanguage, mode) {
  const { data, error } = await state.client.functions.invoke("translate", {
    body: { text, sourceLanguage, targetLanguage, mode },
  });
  if (error) throw error;
  return data;
}

async function requestTranslation(text, source, target) {
  const data = await languageRequest(text, source, target, "translate");
  if (typeof data?.translation !== "string" || !data.translation.trim()) throw new Error("Empty translation");
  return data.translation;
}

function renderPreview() {
  const draft = currentDraft();
  const source = state.account.profile.language;
  const target = state.thread.friend.language;
  const text = draft.text.trim();
  const preview = draft.preview;
  if (preview && (preview.text !== text || preview.source !== source || preview.target !== target)) draft.preview = null;
  $("preview-button").hidden = !text || !target || source === target || Boolean(draft.preview?.translation);
  $("preview-button").disabled = Boolean(draft.preview?.pending);
  $("draft-preview").hidden = !draft.preview;
  $("preview-heading").textContent = draft.preview ? `Preview in ${languageName(target)}` : "";
  $("preview-text").textContent = draft.preview?.translation || (draft.preview?.pending ? "Translating…" : draft.preview ? "Translation unavailable. Try preview again." : "");
}

async function previewDraft() {
  const draft = currentDraft();
  if (draft.preview?.pending || draft.preview?.translation) return;
  const preview = { text: draft.text.trim(), source: state.account.profile.language, target: state.thread.friend.language, pending: true };
  preview.request = requestTranslation(preview.text, preview.source, preview.target);
  draft.preview = preview;
  renderPreview();
  try {
    preview.translation = await preview.request;
  } catch {
    // Keep the draft editable and let the sender retry.
  } finally {
    preview.pending = false;
    if (state.thread && currentDraft() === draft && draft.preview === preview) renderPreview();
  }
}

function onComposerInput(suggest = true) {
  if (!state.thread) return;
  const draft = currentDraft();
  draft.text = $("message-input").value;
  renderPreview();
  autoResize();
  updateComposerButtons();
  clearCorrection();
  const text = draft.text.trim();
  if (!suggest || !correctionEnabled() || text.length < 5) return;
  const version = state.correctionVersion;
  const { language } = state.account.profile;
  state.correctionTimer = setTimeout(async () => {
    try {
      const data = await languageRequest(text, language, language, "correct");
      if (state.correctionVersion !== version || draft.text.trim() !== text) return;
      if (!data?.changed || typeof data.corrected !== "string" || data.corrected.length > MAX_TEXT) return;
      $("correction-text").textContent = data.corrected;
      hide("correction-bar", false);
    } catch {
      // Suggestions are optional, so the composer stays usable if the service is offline.
    }
  }, CORRECTION_DEBOUNCE_MS);
}

function queueSend(event) {
  event.preventDefault();
  const thread = state.thread;
  const account = state.account;
  if (!thread || state.outbox.has(thread.id)) return;
  const draft = currentDraft();
  const text = draft.text.trim();
  if (!text && !draft.files.length) return;
  if (text.length > MAX_TEXT) {
    status("send-status", "Keep messages under 3,000 characters.", true);
    return;
  }
  const { language } = account.profile;
  const target = thread.friend.language || language;
  const files = draft.files.length ? draft.files : [null];
  const parts = files.map((file, index) => ({
    file,
    preview: index === 0 && draft.preview?.source === language && draft.preview.target === target
      && draft.preview.text === text && (draft.preview.pending || draft.preview.translation) ? draft.preview.request : null,
    message: {
      id: crypto.randomUUID(),
      conversation_id: thread.id,
      sender_id: account.id,
      created_at: new Date().toISOString(),
      message_type: file ? file.type.split("/")[0] : "text",
      original_text: index === 0 ? text || null : null,
      original_language: language,
      target_language: target,
      reply_to_id: index === 0 ? draft.reply?.id || null : null,
    },
  }));
  // The job owns a snapshot. Later drafts, settings changes and navigation
  // cannot change what is sent or which conversation receives it.
  const job = { account, chatId: thread.id, parts, failed: null, notice: "", untranslated: false, sending: false };
  state.outbox.set(thread.id, job);
  state.drafts.delete(thread.id);
  renderComposer();
  renderMessages({ follow: true, animateArrival: true });
  void sendJob(job);
}

async function sendJob(job) {
  if (!job || job.sending || state.account !== job.account) return;
  job.sending = true;
  job.failed = null;
  updateOutbox(job, "Sending…");
  let part;
  try {
    for (part of job.parts) {
      if (part.saved) continue;
      if (state.account !== job.account) return;
      const message = await saveMessagePart(job, part);
      part.saved = true;
      if (state.account !== job.account) return;
      if (state.thread?.id === job.chatId) {
        updateMessage(state.thread, message);
        renderMessages();
      }
    }
    state.outbox.delete(job.chatId);
    updateOutbox(job, job.untranslated ? "Sent in the original language. Translation was unavailable." : "");
    scheduleInbox();
  } catch (error) {
    if (state.account !== job.account) return;
    job.failed = part;
    const isMissingReply = error.code === "23514" && error.message?.startsWith("The message you are replying to");
    if (isMissingReply) part.message.reply_to_id = null;
    const detail = isMissingReply ? "The original message was deleted. Retry to send without a reply." : errorMessage(error);
    updateOutbox(job, `Send failed. ${detail}`, true);
  } finally {
    job.sending = false;
  }
}

function updateOutbox(job, notice, isError = false) {
  job.notice = notice;
  if (state.account !== job.account || state.thread?.id !== job.chatId) return;
  status("send-status", notice, isError);
  updateComposerButtons();
  renderMessages();
}

async function saveMessagePart(job, part) {
  const { file, message } = part;
  const { original_text: text, original_language: source, target_language: target } = message;
  if (!part.prepared) {
    message.translated_text = source === target ? text : null;
    if (text && !message.translated_text) {
      updateOutbox(job, `Translating to ${languageName(target)}…`);
      try {
        message.translated_text = await (part.preview || requestTranslation(text, source, target));
      } catch {
        job.untranslated = true;
      }
    }
    part.prepared = true;
  }
  if (state.account !== job.account) throw new Error("Session ended.");
  if (file && !message.media_url) {
    updateOutbox(job, `Uploading ${file.name}…`);
    const path = `${job.chatId}/${job.account.id}-${message.id}.${extension(file)}`;
    const bucket = state.client.storage.from(MEDIA_BUCKET);
    const { error } = await bucket.upload(path, file, { contentType: file.type });
    if (error && String(error.statusCode) !== "409" && error.error !== "Duplicate") throw error;
    message.media_url = bucket.getPublicUrl(path).data.publicUrl;
    message.media_mime_type = file.type;
  }
  if (state.account !== job.account) throw new Error("Session ended.");
  // The server provides the final timestamp. A retry uses the same ID if
  // an earlier insert succeeded but the response was lost.
  const { created_at, ...payload } = message;
  if (part.attempted) {
    const { data, error } = await state.client.from("messages").select("*").eq("id", message.id).maybeSingle();
    if (error) throw error;
    if (data) return data;
    if (state.account !== job.account) throw new Error("Session ended.");
  }
  part.attempted = true;
  const { data, error } = await state.client.from("messages").insert(payload).select().single();
  if (error) throw error;
  return data;
}

function discardSend() {
  const job = state.outbox.get(state.thread?.id);
  if (!job?.failed || job.sending) return;
  state.outbox.delete(job.chatId);
  updateOutbox(job, "");
}

function openSettings() {
  const { profile } = state.account;
  $("settings-name").value = profile.full_name || "";
  $("settings-username").value = profile.username;
  $("settings-language").value = profile.language;
  $("settings-photo-input").value = "";
  $("settings-photo-preview").innerHTML = avatar(profile);
  $("writing-assistance").checked = correctionEnabled();
  status("settings-result");
  $("settings-modal").showModal();
}

async function saveSettings(event) {
  event.preventDefault();
  const account = state.account;
  const button = $("settings-save");
  if (!account || button.disabled) return;
  button.disabled = true;
  status("settings-result");
  try {
    const username = slug($("settings-username").value);
    if (username.length < 3) throw new Error("Use 3–20 letters, numbers, or underscores for your username.");
    const profile = {
      username,
      email: account.user.email.toLowerCase(),
      full_name: $("settings-name").value.trim() || account.profile.full_name,
      language: $("settings-language").value,
    };
    const writing = $("writing-assistance").checked;
    const file = $("settings-photo-input").files[0];
    if (file) profile.profile_photo_url = await uploadPhoto(file, account);
    if (state.account !== account) return;
    const { data, error } = await state.client.from("profiles").update(profile).eq("id", account.id).select().single();
    if (error) throw error;
    if (state.account !== account) return;
    account.profile = data;
    preference(`lc-writing-assistance:${account.id}`, String(writing));
    clearCorrection();
    $("settings-photo-input").value = "";
    clearPhotoPreview("settings-photo-preview");
    $("settings-photo-preview").innerHTML = avatar(data);
    updateAccountLabel();
    if (state.thread) renderChatHeader();
    renderInbox();
    renderMessages();
    if (state.thread) renderReply();
    translateVisibleRows();
    status("settings-result", "Changes saved.");
  } catch (error) {
    if (state.account === account) status("settings-result", error.code === "23505" ? "That username is already taken." : errorMessage(error), true);
  } finally {
    button.disabled = false;
  }
}

function setEmojiPicker(open) {
  $("emoji-picker").inert = !open;
  $("emoji-btn").setAttribute("aria-expanded", String(open));
}

function insertEmoji(event) {
  const button = event.target.closest("button");
  if (!button) return;
  const input = $("message-input");
  const emoji = button.textContent;
  if (input.value.length - (input.selectionEnd - input.selectionStart) + emoji.length > MAX_TEXT) return;
  input.setRangeText(emoji, input.selectionStart, input.selectionEnd, "end");
  input.focus();
  setEmojiPicker(false);
  onComposerInput();
}

function refreshChat() {
  if (!state.account?.profile) return;
  translateVisibleRows();
  void loadInbox();
  if (state.thread) void loadLatest(state.thread);
}

function wireEvents() {
  const on = (id, event, action) => $(id).addEventListener(event, action);
  if (window.speechSynthesis && window.SpeechSynthesisUtterance) {
    const refreshVoices = () => {
      localVoices = window.speechSynthesis.getVoices().filter(voice => voice.localService);
      if (state.thread) renderMessages();
    };
    refreshVoices();
    window.speechSynthesis.addEventListener("voiceschanged", refreshVoices);
  }
  readingObserver = new IntersectionObserver(entries => {
    const thread = state.thread;
    if (!thread) return;
    for (const entry of entries) {
      if (!entry.target.isConnected) continue;
      const id = entry.target.dataset.msgId;
      if (entry.isIntersecting) thread.visibleRows.add(id);
      else thread.visibleRows.delete(id);
    }
    translateVisibleRows();
  }, { root: $("message-list") });
  on("bilingual-view", "click", () => {
    const account = state.account;
    account.bilingual = !account.bilingual;
    preference(`lc-bilingual:${account.id}`, String(account.bilingual));
    renderChatHeader();
    renderMessages();
  });
  on("preview-button", "click", previewDraft);
  on("close-preview", "click", () => {
    currentDraft().preview = null;
    renderPreview();
    $("message-input").focus();
  });
  on("google-sign-in", "click", signIn);
  on("setup-form", "submit", saveProfile);
  on("setup-sign-out", "click", signOut);
  on("sign-out", "click", signOut);
  on("username-input", "input", checkUsername);
  on("start-chat-form", "submit", startChat);
  on("conversation-list", "click", event => {
    const chat = state.inbox.find(item => item.id === event.target.closest("[data-chat-id]")?.dataset.chatId);
    if (chat) openThread(chat);
    if (chat && mobileLayout.matches) $("chat-title").focus();
  });
  on("back-to-inbox", "click", () => showInbox());
  on("refresh-inbox", "click", refreshChat);
  on("refresh-chat", "click", refreshChat);
  on("older-messages", "click", loadOlder);
  on("latest-message", "click", () => scrollToLatest(true));
  on("message-list", "scroll", () => {
    if (!nearBottom()) return;
    hide("latest-message");
    markRead();
  });
  on("message-rows", "click", messageAction);
  on("message-rows", "contextmenu", showContextMenu);
  on("ctx-reply", "click", () => { if (contextMessage) setReply(contextMessage); });
  on("ctx-delete", "click", () => { if (contextMessage) void deleteMessages([contextMessage.id]); });
  on("select-mode-btn", "click", () => setSelection(!state.thread?.selecting));
  on("cancel-select", "click", () => setSelection(false));
  on("delete-selected", "click", () => void deleteMessages([...state.thread.selected]));

  on("composer", "submit", queueSend);
  on("retry-send", "click", () => void sendJob(state.outbox.get(state.thread?.id)));
  on("discard-send", "click", discardSend);
  on("message-input", "input", event => onComposerInput(!event.isComposing));
  on("message-input", "compositionend", () => onComposerInput());
  on("message-input", "keydown", event => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    $("composer").requestSubmit();
  });
  on("attach-btn", "click", () => $("media-input").click());
  on("media-input", "change", stageFiles);
  on("attachment-list", "click", event => {
    const button = event.target.closest("[data-index]");
    if (!button) return;
    currentDraft().files.splice(Number(button.dataset.index), 1);
    renderAttachments();
    updateComposerButtons();
  });
  on("reply-preview-close", "click", () => setReply(null));
  on("accept-correction", "click", () => {
    if ($("correction-bar").classList.contains("hidden")) return;
    $("message-input").value = $("correction-text").textContent;
    onComposerInput(false);
    $("message-input").focus();
  });
  on("dismiss-correction", "click", clearCorrection);
  on("emoji-btn", "click", () => setEmojiPicker($("emoji-picker").inert));
  on("emoji-picker", "click", insertEmoji);
  document.addEventListener("click", event => {
    if (!event.target.closest(".emoji-wrapper")) setEmojiPicker(false);
    hideContextMenu();
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    if (!$("emoji-picker").inert) $("emoji-btn").focus();
    setEmojiPicker(false);
    hideContextMenu();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopPronunciation();
    else refreshChat();
  });
  window.addEventListener("online", refreshChat);
  on("settings-btn", "click", openSettings);
  on("settings-close", "click", () => $("settings-modal").close());
  on("settings-modal", "close", () => clearPhotoPreview("settings-photo-preview"));
  on("settings-form", "submit", saveSettings);
  on("theme-toggle", "click", () => {
    const dark = document.documentElement.dataset.theme !== "dark";
    setTheme(dark);
    preference("lc-theme", dark ? "dark" : "light");
  });
  for (const [prefix, result] of [["setup", "setup-error"], ["settings", "settings-result"]]) {
    on(`${prefix}-upload-photo-btn`, "click", () => $(`${prefix}-photo-input`).click());
    on(`${prefix}-photo-input`, "change", () => previewPhoto(prefix, result));
  }
}

async function init() {
  setTheme(preference("lc-theme") === "dark");
  for (const id of ["language-select", "settings-language"]) {
    $(id).replaceChildren(...LANGUAGES.map(([code, label]) => new Option(label, code)));
  }
  $("emoji-picker").replaceChildren(...[...new Set(EMOJIS)].map(emoji => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = emoji;
    return button;
  }));
  wireEvents();
  if (SUPABASE_URL.startsWith("YOUR_") || SUPABASE_ANON_KEY.startsWith("YOUR_")) {
    status("auth-error", "Add your Supabase URL and publishable key in app.js to sign in.", true);
    return;
  }
  if (!window.supabase) {
    status("auth-error", "Could not connect to LinguaChat. Check your connection and reload.", true);
    return;
  }
  const authParams = new URLSearchParams(location.hash.slice(1));
  if (authParams.has("error")) status("auth-error", "Google sign-in could not finish. Please try again.", true);
  state.client = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  state.client.auth.onAuthStateChange((event, session) => {
    // Defer database requests until Supabase releases its auth lock.
    if (["INITIAL_SESSION", "SIGNED_IN", "SIGNED_OUT"].includes(event)) {
      setTimeout(() => void syncSession(session), 0);
    }
  });
}

init().catch(error => status("auth-error", errorMessage(error), true));

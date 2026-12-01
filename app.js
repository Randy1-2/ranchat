// ============================================================================
//  app.js — the whole app logic (vanilla JS, Firebase v10 loaded from CDN).
//
//  Data layout in Firestore:
//    users/{uid}                  -> { username, name, online, lastActive }
//    groups/{CODE}                -> { name, code, members[], createdBy, createdAt,
//                                      lastText, lastName, lastAt, lastDeleted, typing{} }
//    groups/{CODE}/messages/{id}  -> { type:'msg'|'sys', text, uid, name, createdAt, deleted?, edited? }
//
//  The group's document ID *is* its join code (e.g. "K7M2QX").
// ============================================================================

import { firebaseConfig, APP_NAME } from "./firebase-config.js";

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, signOut, updateProfile,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  initializeFirestore, getFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, getDoc, setDoc, updateDoc, addDoc, collection, query, where, orderBy, limit,
  onSnapshot, serverTimestamp, arrayUnion, arrayRemove, deleteField, writeBatch, documentId,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// ---------------------------------------------------------------- settings --
const EMAIL_DOMAIN     = "@chatapp.app"; // usernames become fake emails: kwame -> kwame@chatapp.app
const ONLINE_WINDOW_MS = 90 * 1000;      // "online" = heartbeat seen in the last 90s
const TYPING_TTL_MS    = 4500;           // typing indicator disappears 4.5s after last keystroke
const MESSAGE_LIMIT    = 100;            // how many recent messages to load per chat

// ----------------------------------------------------------------- helpers --
const $ = (id) => document.getElementById(id);

/** Tiny DOM builder: h("div", {class:"x", onclick:fn}, "text", childNode) */
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null) e.append(kid);
  return e;
}

const hue = (str) => { let n = 0; for (const c of String(str)) n = (n * 31 + c.charCodeAt(0)) % 360; return n; };
const initial = (name) => (String(name || "?").trim()[0] || "?").toUpperCase();
const fmtTime = (d) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function listTime(d) {
  const today = new Date(); const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return fmtTime(d);
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { day: "numeric", month: "short" });
}
function dayLabel(d) {
  const t = new Date(); const y = new Date(); y.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "short" });
}
const ts = (v) => (v && v.toDate ? v.toDate() : new Date());

let toastTimer;
function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2400);
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast("Copied"); }
  catch { toast("Could not copy"); }
}

// ------------------------------------------------------------ bottom sheet --
function openSheet(...nodes) { $("sheet").replaceChildren(...nodes); $("sheet-backdrop").hidden = false; }
function closeSheet() { $("sheet-backdrop").hidden = true; }
$("sheet-backdrop").addEventListener("click", (e) => { if (e.target.id === "sheet-backdrop") closeSheet(); });
const sheetItem = (label, fn, cls = "") =>
  h("button", { class: "sheet-item " + cls, onclick: () => { closeSheet(); fn(); } }, label);

// ------------------------------------------------------------------ theme --
// Dark mode: saved in localStorage; defaults to the phone's own setting.
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem("theme", theme);
  // Keep the phone status bar colour matching the header.
  const brand = getComputedStyle(document.documentElement).getPropertyValue("--brand").trim();
  document.querySelector('meta[name="theme-color"]').setAttribute("content", brand);
}
const toggleTheme = () => applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
applyTheme(localStorage.getItem("theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
$("btn-theme").addEventListener("click", toggleTheme);

// ---------------------------------------------------------------- branding --
document.title = APP_NAME;
document.querySelectorAll(".app-name").forEach((n) => (n.textContent = APP_NAME));

// iOS keyboard fix: keep the layout the same height as the *visible* area.
if (window.visualViewport) {
  const fit = () => { $("app").style.height = visualViewport.height + "px"; window.scrollTo(0, 0); };
  visualViewport.addEventListener("resize", fit); fit();
}

// ------------------------------------------------------ PWA: install prompt --
let installEvent = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvent = e; });
const isStandalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);

if ("serviceWorker" in navigator) {
  addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}

// --------------------------------------------------- Firebase config check --
const configured = firebaseConfig.apiKey && !firebaseConfig.apiKey.startsWith("PASTE");
if (!configured) {
  $("banner").hidden = false;
  $("banner").textContent = "Setup needed: open firebase-config.js and paste your Firebase keys (see README.md).";
  $("screen-auth").hidden = false;
  $("auth-submit").disabled = true;
  throw new Error("Firebase keys not set. Edit firebase-config.js");
}

// --------------------------------------------------------- Firebase init ----
const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);
let db;
try {
  // Offline cache: chats still open without internet and sync when back online.
  db = initializeFirestore(fbApp, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
} catch { db = getFirestore(fbApp); }

// ------------------------------------------------------------------ state --
let me = null;             // { uid, username, name }
let pendingName = null;    // profile name typed during sign-up
let groups = {};           // groups I belong to, by id
let currentId = null;      // id of the open chat
let msgs = [];             // messages of the open chat
let usersMap = {};         // user docs of the open chat's members
let typingTrack = {};      // who is typing (see onGroupUpdate)
let typingSeeded = false;
let lastTypingSent = 0;
let pendingOpen = null;    // open this group as soon as it appears in my list
let unsubGroups = null, unsubMsgs = null, unsubUsers = null, usersKey = "", subTimer = null;
let presenceStarted = false;
let groupsSeeded = false;  // false until the first chat-list load (so old messages never notify)

// ============================================================================
//  AUTH
// ============================================================================
let authMode = "login";
document.querySelectorAll(".tabs button").forEach((b) =>
  b.addEventListener("click", () => {
    authMode = b.dataset.mode;
    document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("on", x === b));
    $("lbl-name").hidden = authMode !== "signup";
    $("auth-submit").textContent = authMode === "signup" ? "Create account" : "Log in";
    $("in-pass").autocomplete = authMode === "signup" ? "new-password" : "current-password";
    $("auth-error").textContent = "";
  }));

function friendlyError(e) {
  const c = e.code || "";
  if (c.includes("email-already-in-use")) return "That username is taken. Try another one.";
  if (/invalid-credential|wrong-password|user-not-found|invalid-login/.test(c)) return "Wrong username or password.";
  if (c.includes("weak-password")) return "Password must be at least 6 characters.";
  if (c.includes("network")) return "No internet connection.";
  if (c.includes("operation-not-allowed")) return "Email/Password sign-in is not enabled in Firebase yet (README, task 4).";
  if (c.includes("too-many")) return "Too many attempts. Wait a minute and try again.";
  if (c.includes("api-key")) return "Firebase keys look wrong. Check firebase-config.js.";
  return e.message || "Something went wrong.";
}

$("auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("auth-error"); err.textContent = "";
  const username = $("in-user").value.trim().toLowerCase();
  const pass = $("in-pass").value;
  if (!/^[a-z0-9_.]{3,20}$/.test(username)) { err.textContent = "Username: 3-20 letters, numbers, _ or ."; return; }
  if (pass.length < 6) { err.textContent = "Password must be at least 6 characters."; return; }
  const btn = $("auth-submit"); btn.disabled = true;
  try {
    if (authMode === "signup") {
      pendingName = $("in-name").value.trim() || username;
      const cred = await createUserWithEmailAndPassword(auth, username + EMAIL_DOMAIN, pass);
      await updateProfile(cred.user, { displayName: pendingName }).catch(() => {});
    } else {
      await signInWithEmailAndPassword(auth, username + EMAIL_DOMAIN, pass);
    }
  } catch (ex) { pendingName = null; err.textContent = friendlyError(ex); }
  btn.disabled = false;
});

onAuthStateChanged(auth, async (user) => {
  if (!user) { me = null; teardown(); showScreen("auth"); return; }

  const username = (user.email || "").split("@")[0];
  let name = pendingName || user.displayName || username;
  try { // returning users: use the saved profile name
    const s = await getDoc(doc(db, "users", user.uid));
    if (s.exists() && s.data().name) name = s.data().name;
  } catch {}
  me = { uid: user.uid, username, name };
  pendingName = null;

  setDoc(doc(db, "users", me.uid), { username, name, online: true, lastActive: serverTimestamp() }, { merge: true }).catch(() => {});
  $("me-line").textContent = "Signed in as " + me.name;
  showScreen("list");
  startPresence();
  listenGroups();
  handlePendingJoin();
});

function showScreen(n) {
  $("screen-auth").hidden = n !== "auth";
  $("screen-list").hidden = n !== "list";
  if (n !== "list") $("screen-chat").hidden = true;
  if (n === "auth") { $("in-pass").value = ""; $("auth-error").textContent = ""; }
}

function teardown() {
  unsubGroups && unsubGroups(); unsubGroups = null;
  closeChat(); groups = {}; $("chat-list").replaceChildren();
}

async function logout() {
  await setOnline(false);
  teardown();
  await signOut(auth);
}

// ============================================================================
//  ONLINE STATUS (heartbeat every 30s while the app is visible)
// ============================================================================
function setOnline(on) {
  if (!me) return Promise.resolve();
  return updateDoc(doc(db, "users", me.uid), { online: on, lastActive: serverTimestamp() }).catch(() => {});
}
function startPresence() {
  if (presenceStarted) return; presenceStarted = true;
  setInterval(() => { if (!document.hidden) setOnline(true); }, 30000);
  document.addEventListener("visibilitychange", () => setOnline(!document.hidden));
  addEventListener("pagehide", () => setOnline(false));
}
function isOnline(u) {
  if (!u || !u.online || !u.lastActive) return false;
  return Date.now() - ts(u.lastActive).getTime() < ONLINE_WINDOW_MS;
}

// ============================================================================
//  CHAT LIST
// ============================================================================
function listenGroups() {
  unsubGroups && unsubGroups(); groupsSeeded = false;
  unsubGroups = onSnapshot(
    query(collection(db, "groups"), where("members", "array-contains", me.uid)),
    (snap) => {
      const prev = groups;
      groups = {};
      snap.forEach((d) => (groups[d.id] = { id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
      // New message from someone else? (skip the first load and my own pending writes)
      if (groupsSeeded) snap.docChanges().forEach((ch) => {
        if (ch.type === "modified" && !ch.doc.metadata.hasPendingWrites) maybeNotify(groups[ch.doc.id], prev[ch.doc.id]);
      });
      groupsSeeded = true;
      renderList();
      if (pendingOpen && groups[pendingOpen]) { const id = pendingOpen; pendingOpen = null; openChat(id); }
      else if (currentId) { groups[currentId] ? onGroupUpdate() : closeChat(); }
    },
    () => toast("Could not load chats. Check Firestore rules.")
  );
}

function renderList() {
  const list = Object.values(groups).sort((a, b) => ts(b.lastAt || b.createdAt) - ts(a.lastAt || a.createdAt));
  $("empty").hidden = list.length > 0;
  $("chat-list").replaceChildren(...list.map((g) => {
    const preview = g.lastDeleted ? "🚫 Message deleted"
      : g.lastText ? `${g.lastName === me.name ? "You" : g.lastName}: ${g.lastText}` : "No messages yet";
    return h("button", { class: "chat-item", onclick: () => openChat(g.id) },
      h("div", { class: "avatar", style: `background:hsl(${hue(g.name)} 45% 42%)` }, initial(g.name)),
      h("div", { class: "mid" },
        h("div", { class: "row1" }, h("span", { class: "name" }, g.name), h("span", { class: "when" }, listTime(ts(g.lastAt || g.createdAt)))),
        h("div", { class: "preview" }, preview)));
  }));
}

// ============================================================================
//  NOTIFICATIONS
//  Works while the app is open or in the background. (Notifications while the app
//  is fully closed need a server: see README "Notifications".)
// ============================================================================
const notifOn = () => localStorage.getItem("notif") === "on" && "Notification" in window && Notification.permission === "granted";

async function toggleNotifications() {
  if (!("Notification" in window)) { toast("This browser doesn't support notifications"); return; }
  if (notifOn()) { localStorage.setItem("notif", "off"); toast("Notifications off"); return; }
  const perm = await Notification.requestPermission();
  if (perm === "granted") { localStorage.setItem("notif", "on"); toast("Notifications on"); }
  else toast("Blocked. Allow notifications for this site in your browser settings.");
}

/** Called when a group document changed: is it a new message from someone else? */
function maybeNotify(g, p) {
  if (!g || !p || !g.lastUid || g.lastUid === me.uid || g.lastDeleted || !g.lastText) return;
  if (ts(g.lastAt).getTime() === ts(p.lastAt).getTime()) return;      // an edit/delete, not a new message
  const body = `${g.lastName}: ${g.lastText}`;
  if (!document.hidden) { if (currentId !== g.id) toast(`${g.name} · ${body}`.slice(0, 90)); return; } // app visible: small in-app toast
  if (!notifOn()) return;
  const opts = { body, tag: g.id, renotify: true, icon: "icons/icon-192.png", badge: "icons/favicon-32.png", data: { group: g.id } };
  navigator.serviceWorker.getRegistration().then((reg) => reg ? reg.showNotification(g.name, opts) : new Notification(g.name, opts)).catch(() => {});
}

// Tapping a notification: the service worker tells us which chat to open.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", (e) => {
    const id = e.data && e.data.group; if (!id || !me) return;
    if (groups[id]) openChat(id); else pendingOpen = id;
  });
}

// ---- floating "+" button: create or join ------------------------------------
$("fab").addEventListener("click", () =>
  openSheet(h("h3", {}, "New chat"),
    sheetItem("➕  Create a group", createSheet),
    sheetItem("🔑  Join with a code or invite link", joinSheet)));

function createSheet() {
  const input = h("input", { class: "field", placeholder: "Group name", maxlength: "40" });
  const err = h("p", { class: "error" });
  const btn = h("button", { class: "btn", onclick: async () => {
    const name = input.value.trim();
    if (!name) { err.textContent = "Enter a group name."; return; }
    btn.disabled = true;
    try { await createGroup(name); closeSheet(); } catch (e) { err.textContent = e.message; btn.disabled = false; }
  } }, "Create group");
  openSheet(h("h3", {}, "New group"), input, err, btn);
  setTimeout(() => input.focus(), 60);
}

function joinSheet() {
  const input = h("input", { class: "field", placeholder: "Code (e.g. K7M2QX) or invite link", autocapitalize: "characters", autocorrect: "off" });
  const err = h("p", { class: "error" });
  const btn = h("button", { class: "btn", onclick: async () => {
    btn.disabled = true;
    try { await joinGroup(input.value); closeSheet(); } catch (e) { err.textContent = e.message; btn.disabled = false; }
  } }, "Join group");
  openSheet(h("h3", {}, "Join a group"), input, err, btn);
  setTimeout(() => input.focus(), 60);
}

function newCode() {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no confusing 0/O/1/I
  const r = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(r, (n) => A[n % A.length]).join("");
}

async function systemMessage(groupId, text) {
  return addDoc(collection(db, "groups", groupId, "messages"),
    { type: "sys", text, uid: me.uid, name: me.name, createdAt: serverTimestamp() });
}

async function createGroup(name) {
  for (let i = 0; i < 5; i++) {
    const code = newCode();
    const ref = doc(db, "groups", code);
    if ((await getDoc(ref)).exists()) continue;
    await setDoc(ref, {
      name, code, members: [me.uid], createdBy: me.uid, createdAt: serverTimestamp(),
      lastText: "", lastName: "", lastUid: "", lastAt: serverTimestamp(), lastDeleted: false, typing: {},
    });
    pendingOpen = code;
    await systemMessage(code, `${me.name} created the group "${name}"`).catch(() => {});
    return;
  }
  throw new Error("Could not create a group. Try again.");
}

/** Accepts "K7M2QX" or a full invite link like https://site/?join=K7M2QX */
function parseCode(s) {
  s = (s || "").trim();
  try { s = new URL(s).searchParams.get("join") || s; } catch {}
  return s.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

async function joinGroup(raw) {
  const code = parseCode(raw);
  if (!code) throw new Error("Enter a group code.");
  let snap;
  try { snap = await getDoc(doc(db, "groups", code)); }
  catch { throw new Error("Could not reach the server. Check your internet."); }
  if (!snap.exists()) throw new Error("No group found with that code.");
  if (!snap.data().members.includes(me.uid)) {
    await updateDoc(doc(db, "groups", code), { members: arrayUnion(me.uid) });
    await systemMessage(code, `${me.name} joined`).catch(() => {});
  }
  if (groups[code]) openChat(code); else pendingOpen = code;
}

// Invite link support: https://yoursite/?join=CODE
function handlePendingJoin() {
  const fromUrl = new URLSearchParams(location.search).get("join");
  if (fromUrl) { localStorage.setItem("pendingJoin", fromUrl); history.replaceState(null, "", location.pathname); }
  const code = localStorage.getItem("pendingJoin");
  if (!code || !me) return;
  localStorage.removeItem("pendingJoin");
  joinGroup(code).then(() => toast("Joined group")).catch((e) => toast(e.message));
}
if (new URLSearchParams(location.search).get("join")) {
  localStorage.setItem("pendingJoin", new URLSearchParams(location.search).get("join"));
  history.replaceState(null, "", location.pathname); // if not logged in yet, join after login
}

// ---- header menu ------------------------------------------------------------
$("btn-menu").addEventListener("click", () => {
  const items = [
    h("h3", {}, me.name),
    h("p", { class: "sheet-note" }, "@" + me.username),
    sheetItem("✏️  Edit profile name", editNameSheet),
    sheetItem(notifOn() ? "🔕  Turn off notifications" : "🔔  Turn on notifications", toggleNotifications),
    sheetItem(document.documentElement.dataset.theme === "dark" ? "☀️  Switch to light mode" : "🌙  Switch to dark mode", toggleTheme),
  ];
  if (!isStandalone && installEvent) items.push(sheetItem("📲  Install app", () => { installEvent.prompt(); installEvent = null; }));
  if (!isStandalone && isIOS) items.push(sheetItem("📲  Install on iPhone", () => toast("Tap Share, then Add to Home Screen")));
  items.push(sheetItem("Log out", logout, "danger"));
  openSheet(...items);
});

function editNameSheet() {
  const input = h("input", { class: "field", maxlength: "30", value: me.name });
  const btn = h("button", { class: "btn", onclick: async () => {
    const name = input.value.trim(); if (!name) return;
    me.name = name;
    await updateDoc(doc(db, "users", me.uid), { name }).catch(() => {});
    await updateProfile(auth.currentUser, { displayName: name }).catch(() => {});
    $("me-line").textContent = "Signed in as " + name; closeSheet(); toast("Name updated");
  } }, "Save");
  openSheet(h("h3", {}, "Profile name"), input, h("p", {}), btn);
}

// ============================================================================
//  CHAT SCREEN
// ============================================================================
function openChat(id) {
  if (!groups[id]) { pendingOpen = id; return; }
  closeChat();
  currentId = id; msgs = []; usersMap = {}; typingTrack = {}; typingSeeded = false; usersKey = "";
  $("messages").replaceChildren(); $("in-msg").value = ""; autosize();
  $("screen-chat").hidden = false;
  history.pushState({ chat: id }, "");

  onGroupUpdate();
  unsubMsgs = onSnapshot(
    query(collection(db, "groups", id, "messages"), orderBy("createdAt", "desc"), limit(MESSAGE_LIMIT)),
    (snap) => {
      msgs = snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) })).reverse();
      renderMessages();
    });
  subTimer = setInterval(updateSubtitle, 1000);
}

function closeChat() {
  unsubMsgs && unsubMsgs(); unsubUsers && unsubUsers(); clearInterval(subTimer);
  unsubMsgs = unsubUsers = subTimer = null; currentId = null; usersKey = "";
  if (editing) { editing = null; $("edit-bar").hidden = true; }
  $("screen-chat").hidden = true;
}

$("btn-back").addEventListener("click", () => {
  if (history.state && history.state.chat) history.back(); else closeChat();
});
addEventListener("popstate", () => { if (currentId) closeChat(); }); // Android back button
history.replaceState(null, "");

/** Called whenever the open group's document changes (name, members, typing). */
function onGroupUpdate() {
  const g = groups[currentId]; if (!g) return;
  $("chat-title").textContent = g.name;
  const av = $("chat-avatar"); av.textContent = initial(g.name); av.style.background = `hsl(${hue(g.name)} 45% 42%)`;

  // Typing indicator: we refresh a 4.5s timer each time someone's typing stamp changes.
  // (Using our own clock avoids problems when phone clocks differ.)
  const t = g.typing || {};
  for (const u of Object.keys(typingTrack)) if (!t[u]) delete typingTrack[u];
  for (const [u, v] of Object.entries(t)) {
    if (u === me.uid || !v) continue;
    if (!typingSeeded) typingTrack[u] = { t: v.t, n: v.n, until: 0 }; // ignore old leftovers on open
    else if (!typingTrack[u] || typingTrack[u].t !== v.t) typingTrack[u] = { t: v.t, n: v.n, until: Date.now() + TYPING_TTL_MS };
  }
  typingSeeded = true;

  watchMembers(g);
  updateSubtitle();
}

function watchMembers(g) {
  const ids = g.members.slice(0, 30); // Firestore "in" queries allow max 30 ids
  const key = ids.join(",");
  if (key === usersKey) return;
  usersKey = key; unsubUsers && unsubUsers();
  unsubUsers = onSnapshot(query(collection(db, "users"), where(documentId(), "in", ids)), (snap) => {
    snap.forEach((d) => (usersMap[d.id] = d.data({ serverTimestamps: "estimate" })));
    updateSubtitle();
  }, () => {});
}

function updateSubtitle() {
  const g = groups[currentId]; if (!g) return;
  const now = Date.now();
  const typers = Object.values(typingTrack).filter((x) => x.until > now).map((x) => x.n);
  const sub = $("chat-sub");
  sub.classList.toggle("typing", typers.length > 0);
  if (typers.length === 1) sub.textContent = `${typers[0]} is typing…`;
  else if (typers.length > 1) sub.textContent = `${typers.slice(0, 2).join(", ")} are typing…`;
  else {
    const online = g.members.filter((u) => isOnline(usersMap[u])).length;
    sub.textContent = `${g.members.length} member${g.members.length === 1 ? "" : "s"} · ${online} online`;
  }
}

function renderMessages() {
  const box = $("messages");
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
  const wasEmpty = !box.children.length;
  box.replaceChildren();
  let lastDay = "", lastUid = null;

  for (const m of msgs) {
    const d = ts(m.createdAt);
    if (d.toDateString() !== lastDay) {
      box.append(h("div", { class: "day" }, h("span", {}, dayLabel(d)))); lastDay = d.toDateString(); lastUid = null;
    }
    if (m.type === "sys") { box.append(h("div", { class: "sys" }, h("span", {}, m.text))); lastUid = null; continue; }

    const mine = m.uid === me.uid;
    const first = m.uid !== lastUid;
    const bubble = h("div", { class: "bubble" + (m.deleted ? " deleted" : "") },
      !mine && first ? h("div", { class: "sender", style: `color:hsl(${hue(m.uid)} 55% var(--sender-l))` }, m.name) : null,
      h("span", { class: "text" }, m.deleted ? "🚫 This message was deleted" : m.text),
      h("span", { class: "meta" }, m.edited && !m.deleted ? h("span", { class: "edited" }, "edited") : null, fmtTime(d)));
    bubble.addEventListener("click", () => { if (!window.getSelection().toString()) messageMenu(m); });
    box.append(h("div", { class: "row " + (mine ? "me" : "them") + (first ? " first" : "") }, bubble));
    lastUid = m.uid;
  }
  const last = msgs[msgs.length - 1];
  if (wasEmpty || nearBottom || (last && last.uid === me.uid)) box.scrollTop = box.scrollHeight;
}

// ---- tap a message: copy / delete ------------------------------------------
function messageMenu(m) {
  if (m.deleted) return;
  const items = [h("div", { class: "msg-preview" }, m.text), sheetItem("Copy text", () => copyText(m.text))];
  if (m.uid === me.uid) {
    items.push(sheetItem("✏️  Edit message", () => startEdit(m)));
    items.push(sheetItem("Delete message", () => deleteMessage(m), "danger"));
  }
  openSheet(...items);
}

async function deleteMessage(m) {
  const gref = doc(db, "groups", currentId);
  const b = writeBatch(db);
  b.update(doc(gref, "messages", m.id), { deleted: true, text: "" });
  if (msgs[msgs.length - 1]?.id === m.id) b.update(gref, { lastDeleted: true, lastText: "" });
  try { await b.commit(); } catch { toast("Could not delete"); }
}

// ---- edit a sent message ------------------------------------------------------
let editing = null; // the message being edited, or null when writing a new one

function startEdit(m) {
  editing = m;
  $("edit-bar").hidden = false;
  input.value = m.text; autosize(); input.focus();
}
function cancelEdit() {
  if (!editing) return;
  editing = null; $("edit-bar").hidden = true;
  input.value = ""; autosize();
}
$("edit-cancel").addEventListener("click", cancelEdit);

async function saveEdit(text) {
  const m = editing; cancelEdit();
  if (text === m.text) return; // nothing changed
  const gref = doc(db, "groups", currentId);
  const b = writeBatch(db);
  b.update(doc(gref, "messages", m.id), { text, edited: true });
  // If it's the newest message, update the chat-list preview too.
  if (msgs[msgs.length - 1]?.id === m.id) b.update(gref, { lastText: text });
  try { await b.commit(); toast("Message edited"); } catch { toast("Could not edit"); }
}

// ---- composer ---------------------------------------------------------------
const input = $("in-msg");
function autosize() { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 120) + "px"; }

input.addEventListener("input", () => {
  autosize();
  // Typing indicator: write at most once every 2.5s while typing.
  const now = Date.now();
  if (currentId && input.value && now - lastTypingSent > 2500) {
    lastTypingSent = now;
    updateDoc(doc(db, "groups", currentId), { [`typing.${me.uid}`]: { n: me.name, t: now } }).catch(() => {});
  }
});
input.addEventListener("keydown", (e) => { // Enter sends on desktop; on phones Enter = new line
  if (e.key === "Enter" && !e.shiftKey && matchMedia("(pointer:fine)").matches) { e.preventDefault(); sendMessage(); }
});
$("composer").addEventListener("submit", (e) => { e.preventDefault(); sendMessage(); });

async function sendMessage() {
  const text = input.value.trim();
  if (!text || !currentId) return;
  if (editing) return saveEdit(text);
  input.value = ""; autosize(); input.focus();

  const gref = doc(db, "groups", currentId);
  const b = writeBatch(db);
  b.set(doc(collection(gref, "messages")), { type: "msg", text, uid: me.uid, name: me.name, createdAt: serverTimestamp() });
  b.update(gref, { lastText: text, lastName: me.name, lastUid: me.uid, lastAt: serverTimestamp(), lastDeleted: false, [`typing.${me.uid}`]: deleteField() });
  lastTypingSent = 0;
  try { await b.commit(); } catch { toast("Message not sent"); input.value = text; autosize(); }
}

// ============================================================================
//  GROUP INFO (tap the chat title)
// ============================================================================
function inviteLink(code) { return location.origin + location.pathname + "?join=" + code; }

$("btn-info").addEventListener("click", groupInfo);
$("btn-chat-menu").addEventListener("click", groupInfo);

function groupInfo() {
  const g = groups[currentId]; if (!g) return;
  const link = inviteLink(g.id);
  const members = g.members.map((uid) => {
    const u = usersMap[uid];
    return h("div", { class: "member" },
      h("span", { class: "dot" + (isOnline(u) ? " on" : "") }),
      h("span", {}, (u ? u.name : "Member") + (uid === me.uid ? " (you)" : "")));
  });
  openSheet(
    h("h3", {}, g.name),
    h("p", { class: "sheet-note" }, "Share this code so friends can join:"),
    h("div", { class: "code-box" }, g.id),
    h("button", { class: "btn", onclick: () => copyText(g.id) }, "Copy code"),
    h("button", { class: "btn ghost", onclick: async () => {
      if (navigator.share) { try { await navigator.share({ title: g.name, text: `Join "${g.name}" on ${APP_NAME}`, url: link }); return; } catch { return; } }
      copyText(link);
    } }, "Share invite link"),
    h("h3", { style: "margin-top:18px" }, `Members (${g.members.length})`),
    ...members,
    h("button", { class: "sheet-item danger", onclick: () => confirmLeave(g) }, "Leave group"));
}

function confirmLeave(g) {
  openSheet(h("h3", {}, `Leave "${g.name}"?`),
    h("p", { class: "sheet-note" }, "You can rejoin later with the group code."),
    h("button", { class: "btn", onclick: async () => {
      closeSheet();
      try {
        await systemMessage(g.id, `${me.name} left`).catch(() => {});
        await updateDoc(doc(db, "groups", g.id), { members: arrayRemove(me.uid), [`typing.${me.uid}`]: deleteField() });
      } catch { toast("Could not leave"); }
    } }, "Leave"),
    h("button", { class: "btn ghost", onclick: closeSheet }, "Cancel"));
}

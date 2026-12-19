/* ==========================================================================
   chat.js — محادثة واحدة (زي واتساب): فقاعات، وقت، ✓✓، بيكتب…، لحظي
   ========================================================================== */

import { api } from "../backend.js";
import * as ui from "../ui.js";
import { requireSession } from "../guard.js";

const session = await requireSession();
if (!session) throw new Error("no session");

const otherId = new URLSearchParams(location.search).get("with");
let threadId = null;
let messages = [];
let unsubscribe = null;
let typingTimer = null;
let lastTypingSent = 0;

ui.renderShell({
  active: "chats",
  profile: session.profile,
  title: "محادثة",
  subtitle: "لحظي"
});

function bubble(m) {
  const tick = m.mine ? `<span class="bubble__tick${m.read ? " is-read" : ""}" title="${m.read ? "اتقرأت" : "اتوصلت"}">✓✓</span>` : "";
  return `
    <div class="bubble ${m.mine ? "bubble--mine" : "bubble--theirs"}">
      <div class="bubble__text">${ui.esc(m.body)}</div>
      <div class="bubble__meta">${ui.fmtChatTime(m.at)} ${tick}</div>
    </div>`;
}

function scrollToEnd() {
  const s = ui.qs("#chatStream");
  if (s) s.scrollTop = s.scrollHeight;
}

function renderMessages() {
  const box = ui.qs("#chatStream");
  if (!messages.length) {
    box.innerHTML = `<div class="empty">${ui.icon("chat")}<strong>ابدأ الكلام</strong>اكتب أول رسالة تحت.</div>`;
    return;
  }
  box.innerHTML = messages.map(bubble).join("");
  scrollToEnd();
}

async function load() {
  const err = ui.qs("#chatError");
  err.hidden = true;
  if (!otherId) {
    err.textContent = "مفيش محادثة محددة — اختار حد من قايمة المحادثات.";
    err.hidden = false;
    return;
  }
  try {
    const info = await api.openThread(otherId);
    threadId = info.threadId;
    ui.qs("#chatName").textContent = info.otherName || "محادثة";
    ui.qs("#chatMeta").textContent = info.otherRole === "teacher" ? "معلم" : info.otherRole === "student" ? "طالب" : "";
    messages = await api.threadMessages(threadId);
    renderMessages();
  } catch (e) {
    ui.qs("#chatName").textContent = "المحادثة مش متاحة";
    ui.qs("#chatMeta").textContent = e.message || "";
    ui.qs("#chatStream").innerHTML = `<div class="empty">${ui.icon("lock")}<strong>مش مسموح</strong>${ui.esc(e.message || "مالكش صلاحية المحادثة دي")}</div>`;
  }
}

async function reload() {
  if (!threadId) return;
  try {
    messages = await api.threadMessages(threadId);
    renderMessages();
  } catch (e) {}
}

ui.qs("#chatForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = ui.qs("#chatInput");
  const btn = ui.qs("#chatSend");
  const body = input.value.trim();
  if (!body || !threadId) return;
  input.value = "";
  btn.disabled = true;
  try {
    await api.sendDirectMessage(threadId, body);
    await reload();
  } catch (err) {
    ui.toast(err.message || "تعذّر إرسال الرسالة", "err");
    input.value = body;
  }
  btn.disabled = false;
  input.focus();
});

/* "بيكتب…" — بنبعت إشارة كل 3 ثواني بالكتير */
ui.qs("#chatInput").addEventListener("input", () => {
  if (!threadId) return;
  const now = Date.now();
  if (now - lastTypingSent < 3000) return;
  lastTypingSent = now;
  api.setTyping(threadId).catch(() => {});
});

/* كل 3 ثواني بنشوف لو الطرف التاني بيكتب */
function startTypingWatch() {
  clearInterval(typingTimer);
  typingTimer = setInterval(async () => {
    if (!threadId || document.hidden) return;
    try {
      const list = await api.threadTyping(threadId);
      const el = ui.qs("#chatTyping");
      if (list && list.length) {
        el.textContent = "بيكتب…";
        el.hidden = false;
      } else {
        el.hidden = true;
      }
    } catch (e) {}
  }, 3000);
}

await load();
startTypingWatch();

try {
  unsubscribe = api.subscribeInbox({
    onMessage: (row) => {
      if (!row || !threadId) return;
      if (row.thread_id !== threadId) return;
      reload();
    }
  });
} catch (e) { /* Realtime مش متاح — بنحدّث عند الإرسال */ }

window.addEventListener("beforeunload", () => {
  if (unsubscribe) unsubscribe();
  clearInterval(typingTimer);
});

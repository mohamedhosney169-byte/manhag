/* ==========================================================================
   notifications.js — جرس الإشعارات + العدّادات اللحظية
   --------------------------------------------------------------------------
   بيركّب جرس في الهيدر فيه عدد غير المقروء، وبيعرض آخر الإشعارات في قائمة
   منسدلة، وكل إشعار بيفتح الحاجة بتاعته (طلب اشتراك، دفع، رسالة، حصة…).
   بيشتغل لحظي عبر Supabase Realtime.
   ========================================================================== */

import { api } from "./backend.js";
import * as ui from "./ui.js";

let mounted = false;
let panel = null;
let unsubscribe = null;
let refreshTimer = null;

function bellMarkup() {
  return `
    <div class="bell" id="notifBell">
      <button class="iconbtn bell__btn" type="button" id="bellBtn" aria-label="الإشعارات" aria-haspopup="true" aria-expanded="false">
        ${ui.icon("bell")}
        <span class="bell__badge" id="bellBadge" hidden>0</span>
      </button>
      <div class="bell__panel" id="bellPanel" hidden>
        <div class="bell__head">
          <strong>الإشعارات</strong>
          <button class="btn btn--ghost btn--sm" type="button" id="bellReadAll">تعليم الكل كمقروء</button>
        </div>
        <div class="bell__list" id="bellList">
          <div class="bell__empty">بيتم التحميل…</div>
        </div>
        <a class="bell__foot" href="chats.html">كل المحادثات</a>
      </div>
    </div>`;
}

async function refreshCounts() {
  const badge = ui.qs("#bellBadge");
  if (!badge) return;
  try {
    const c = await api.inboxCounts();
    const total = Number(c?.notifications || 0) + Number(c?.messages || 0);
    badge.textContent = total > 99 ? "99+" : String(total);
    badge.hidden = total === 0;
    const navChats = ui.qs('[data-nav-badge="chats"]');
    if (navChats) {
      const n = Number(c?.messages || 0);
      navChats.textContent = n > 99 ? "99+" : String(n);
      navChats.hidden = n === 0;
    }
  } catch (e) { /* الشبكة ممكن تقطع — مش مشكلة */ }
}

async function loadFeed() {
  const list = ui.qs("#bellList");
  if (!list) return;
  try {
    const items = await api.notificationsFeed(12);
    if (!items.length) {
      list.innerHTML = '<div class="bell__empty">مفيش إشعارات لسه</div>';
      return;
    }
    list.innerHTML = items.map((n) => `
      <button class="bell__item${n.read ? "" : " is-unread"}" type="button" data-notif="${ui.esc(n.id)}" data-link="${ui.esc(n.link || "")}">
        <span class="bell__dot" aria-hidden="true"></span>
        <span class="bell__body">
          <span class="bell__title">${ui.esc(n.title)}</span>
          ${n.body ? `<span class="bell__text">${ui.esc(n.body)}</span>` : ""}
          <span class="bell__time">${ui.fmtDateTime(n.at)}</span>
        </span>
      </button>`).join("");
  } catch (err) {
    list.innerHTML = `<div class="bell__empty">تعذّر تحميل الإشعارات</div>`;
  }
}

function openPanel() {
  if (!panel) return;
  panel.hidden = false;
  ui.qs("#bellBtn")?.setAttribute("aria-expanded", "true");
  loadFeed();
}

function closePanel() {
  if (!panel) return;
  panel.hidden = true;
  ui.qs("#bellBtn")?.setAttribute("aria-expanded", "false");
}

/** يركّب الجرس في الهيدر. بينتظر ظهور الهيدر لو لسه بيتبني. */
export function mountBell(tries = 0) {
  if (mounted) return;
  const topbar = ui.qs("#topbar");
  if (!topbar || !topbar.children.length) {
    if (tries < 40) setTimeout(() => mountBell(tries + 1), 100);
    return;
  }
  mounted = true;
  topbar.insertAdjacentHTML("beforeend", bellMarkup());
  panel = ui.qs("#bellPanel");

  ui.qs("#bellBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (panel.hidden) openPanel(); else closePanel();
  });
  ui.qs("#bellReadAll")?.addEventListener("click", async () => {
    try { await api.markAllNotificationsRead(); }
    catch { ui.toast("تعذّر تعليم الإشعارات كمقروءة", "err"); return; }
    await loadFeed();
    await refreshCounts();
  });
  panel?.addEventListener("click", async (e) => {
    const item = e.target.closest("[data-notif]");
    if (!item) return;
    e.stopPropagation();
    try {
      await api.markNotificationRead(item.dataset.notif);
      item.classList.remove("is-unread");
      refreshCounts();
    } catch { ui.toast("تعذّر حفظ حالة قراءة الإشعار", "err"); }
    const link = item.dataset.link;
    if (link) location.href = link;
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest("#notifBell")) closePanel();
  });

  refreshCounts();
  refreshTimer = setInterval(refreshCounts, 60000);

  try {
    unsubscribe = api.subscribeInbox({
      onMessage: () => refreshCounts(),
      onNotification: (row) => {
        refreshCounts();
        if (row && row.title) ui.toast(row.title, "info", 5000);
      }
    });
  } catch (e) { /* Realtime مش متاح — العدّاد هيفضل شغال بالتحديث الدوري */ }
}

export function unmountBell() {
  if (unsubscribe) unsubscribe();
  unsubscribe = null;
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = null;
  mounted = false;
}

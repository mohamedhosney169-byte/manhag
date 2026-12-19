/* ==========================================================================
   ui.js — أدوات مشتركة لكل الصفحات (أيقونات، تنبيهات، شريط جانبي، شارات)
   مفيش أي كود خاص بقاعدة بيانات هنا، فتقدر تعدّل الشكل براحتك.
   ========================================================================== */

import { APP, ROLES } from "./config.js?v=20261219-1055";

/* ------------------------------ اختيار عناصر ------------------------------ */
export const qs = (sel, root = document) => root.querySelector(sel);
export const qsa = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/* ------------------------------ حماية النصوص ------------------------------ */
export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

/* ------------------------------ أيقونات ------------------------------ */
const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>',
  shield: '<path d="M12 3l7 3v6c0 4.2-2.9 7.7-7 9-4.1-1.3-7-4.8-7-9V6l7-3Z"/><path d="m9 12 2 2 4-4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-3.9 3.6-7 8-7s8 3.1 8 7"/>',
  users: '<circle cx="9" cy="8" r="3.4"/><path d="M2.5 20c0-3.3 2.9-6 6.5-6s6.5 2.7 6.5 6"/><path d="M16 5.2A3.4 3.4 0 0 1 16 12"/><path d="M17.5 14.4c2.4.7 4 2.7 4 5.1"/>',
  settings: '<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2 2 2 0 1 1-4 0 1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 4.6 15a2 2 0 1 1 0-4 1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 11.5 4a2 2 0 1 1 4 0 1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 22 11a2 2 0 1 1 0 4Z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.2a2.6 2.6 0 1 1 3.6 2.4c-.7.3-1.1 1-1.1 1.7v.4"/><circle cx="12" cy="17" r=".6" fill="currentColor"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><circle cx="12" cy="7.8" r=".7" fill="currentColor"/>',
  logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 16l-4-4 4-4"/><path d="M6 12h9"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"/>',
  check: '<path d="m4 12.5 5 5L20 6.5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m16.5 16.5 4 4"/>',
  book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15H6.5A2.5 2.5 0 0 0 4 20.5Z"/><path d="M19 18v3H6.5"/>',
  cap: '<path d="m3 9 9-4 9 4-9 4-9-4Z"/><path d="M7 11v4.5c0 1.4 2.2 2.5 5 2.5s5-1.1 5-2.5V11"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m4 7 8 6 8-6"/>',
  phone: '<path d="M6.5 3h3l1.5 4-2 1.5a12 12 0 0 0 5.5 5.5L16 12l4 1.5v3a2.5 2.5 0 0 1-2.7 2.5A16.5 16.5 0 0 1 3.5 5.7 2.5 2.5 0 0 1 6 3Z"/>',
  lock: '<rect x="4" y="10" width="16" height="10" rx="2.5"/><path d="M8 10V7.5a4 4 0 0 1 8 0V10"/>',
  bell: '<path d="M18 8a6 6 0 1 0-12 0c0 5-2 6-2 6h16s-2-1-2-6Z"/><path d="M10.5 20a2 2 0 0 0 3 0"/>',
  chat: '<path d="M21 12a8 8 0 0 1-8 8H8l-4 3v-5.5A8 8 0 0 1 13 4a8 8 0 0 1 8 8Z"/>',
  send: '<path d="M4 12 20 4l-6 16-3-7-7-1Z"/>',
  friends: '<circle cx="9" cy="9" r="3.2"/><path d="M3.5 19c.6-3 2.8-4.6 5.5-4.6S14 16 14.6 19"/><circle cx="17" cy="10" r="2.6"/><path d="M15.5 19c.3-2 1.5-3.4 3.5-3.4 1 0 1.8.3 2.4.9"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3 2"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  trash: '<path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/>',
  edit: '<path d="M4 20h4L20 8l-4-4L4 16Z"/>',
  arrow: '<path d="M14 6l-6 6 6 6"/>'
};

export function icon(name, cls = "") {
  const body = ICONS[name] || ICONS.info;
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"
    aria-hidden="true">${body}</svg>`;
}

/* يحوّل أي عنصر فيه data-icon="اسم الأيقونة" لأيقونة SVG */
export function hydrateIcons(root = document) {
  qsa("[data-icon]", root).forEach((el) => {
    el.innerHTML = icon(el.dataset.icon);
  });
}

/* ------------------------------ التواريخ ------------------------------ */
const dateFmt = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { day: "numeric", month: "long", year: "numeric" });
const timeFmt = new Intl.DateTimeFormat("ar-EG-u-nu-latn", { hour: "numeric", minute: "2-digit" });

export function fmtDate(ts) {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  return dateFmt.format(d);
}
export function fmtDateTime(ts) {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  return `${dateFmt.format(d)} — ${timeFmt.format(d)}`;
}

/**
 * وقت زي تطبيقات المحادثة: النهاردة → الساعة بس، إمبارح → "إمبارح"،
 * وأي يوم أقدم → التاريخ.
 */
export function fmtChatTime(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, now)) return timeFmt.format(d);
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return "إمبارح";
  return dateFmt.format(d);
}

/* ------------------------------ الشارات ------------------------------ */
/**
 * نص السعر: "مجاني" لو صفر أو مش محدد، وإلا المبلغ بالجنيه مع المدة.
 * @param {number|string} price السعر
 * @param {number|string} [days] مدة الاشتراك بالأيام
 */
export function priceLabel(price, days) {
  const n = Number(price || 0);
  if (!Number.isFinite(n) || n <= 0) return "مجاني";
  const amount = `${n.toLocaleString("en-US")} جنيه`;
  const d = Number(days || 0);
  if (d >= 365) return `${amount} / سنة`;
  if (d >= 90) return `${amount} / 3 شهور`;
  if (d >= 28) return `${amount} / شهر`;
  if (d > 1) return `${amount} / ${d} يوم`;
  return amount;
}

export function roleBadge(role) {
  if (!role || !ROLES[role]) return `<span class="badge">بدون دور</span>`;
  return `<span class="badge badge--${role}">${esc(ROLES[role].label)}</span>`;
}

const STATUS_LABEL = {
  pending: "بانتظار الموافقة",
  active: "نشط",
  suspended: "موقوف",
  rejected: "مرفوض"
};

export function statusLabel(status) { return STATUS_LABEL[status] || "غير معروف"; }

export function statusBadge(status) {
  const key = STATUS_LABEL[status] ? status : "pending";
  return `<span class="badge badge--${key}">${esc(statusLabel(status))}</span>`;
}

/* ------------------------------ التنبيهات (توست) ------------------------------ */
function toastHost() {
  let host = qs("#toasts");
  if (!host) {
    host = document.createElement("div");
    host.id = "toasts";
    host.className = "toasts";
    document.body.appendChild(host);
  }
  return host;
}

export function toast(message, type = "info", ms = 4200) {
  const host = toastHost();
  const previous = [...host.children].find((item) => item.dataset.type === type && item.textContent === String(message));
  if (previous) previous.remove();
  while (host.childElementCount >= 2) host.firstElementChild.remove();
  const el = document.createElement("div");
  el.className = `toast${type === "ok" ? " toast--ok" : type === "err" ? " toast--err" : ""}`;
  el.dataset.type = type;
  el.setAttribute("role", type === "err" ? "alert" : "status");
  el.textContent = message;
  host.appendChild(el);
  setTimeout(() => {
    el.style.transition = "opacity .2s";
    el.style.opacity = "0";
    setTimeout(() => el.remove(), 220);
  }, ms);
}

/* ------------------------------ زر مشغول ------------------------------ */
export function setBusy(btn, busy, busyText = "لحظة…") {
  if (!btn) return;
  if (busy) {
    btn.dataset.label = btn.innerHTML;
    btn.innerHTML = `<span class="spinner"></span> ${esc(busyText)}`;
    btn.disabled = true;
    btn.classList.add("is-busy");
  } else {
    if (btn.dataset.label) btn.innerHTML = btn.dataset.label;
    btn.disabled = false;
    btn.classList.remove("is-busy");
  }
}

export function showError(node, message) {
  if (!node) return;
  if (!message) { node.hidden = true; node.textContent = ""; return; }
  node.setAttribute("role", "alert");
  node.hidden = false;
  node.textContent = message;
}

/** حالة موحّدة للقوائم والجداول، مع زر إعادة محاولة حقيقي عند فشل القراءة. */
export function listState(node, { kind = "empty", iconName = "info", title, detail = "", retry, columns } = {}) {
  if (!node) return;
  node.setAttribute("aria-busy", String(kind === "loading"));
  const role = kind === "error" ? "alert" : "status";
  const html = `<div class="empty collection-state">
    ${kind === "loading" ? '<div class="skeleton" aria-hidden="true"></div>' : icon(iconName)}
    <div role="${role}"><strong>${esc(title)}</strong>${detail ? `<p>${esc(detail)}</p>` : ""}</div>
    ${retry ? '<button class="btn btn--ghost btn--sm" type="button" data-list-retry>إعادة المحاولة</button>' : ""}
  </div>`;
  node.innerHTML = columns ? `<tr><td colspan="${Number(columns)}">${html}</td></tr>` : html;
  if (retry) node.querySelector("[data-list-retry]")?.addEventListener("click", () => retry());
}

export function listReady(node) { node?.setAttribute("aria-busy", "false"); }

/* ------------------------------ الثيم (فاتح/داكن) ------------------------------ */
const THEME_KEY = "edu_theme";

export function currentTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === "dark" || saved === "light") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(THEME_KEY, theme);
  qsa("[data-theme-icon]").forEach((btn) => { btn.innerHTML = icon(theme === "dark" ? "sun" : "moon"); });
}

export function initTheme() { applyTheme(currentTheme()); }

export function toggleTheme() {
  applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
}

/* ------------------------------ الاسم المختصر ------------------------------ */
export function initials(name) {
  const clean = String(name || "").trim();
  if (!clean) return "؟";
  const parts = clean.split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]).join("");
}

export function avatarHTML(profile, size = "") {
  const name = profile?.profile?.fullName || profile?.meta?.username || "؟";
  const photo = profile?.profile?.photoURL;
  const cls = `avatar${size === "lg" ? " avatar--lg" : ""}`;
  if (photo) return `<span class="${cls}"><img src="${esc(photo)}" alt=""></span>`;
  return `<span class="${cls}">${esc(initials(name))}</span>`;
}

/* ------------------------------ القائمة الجانبية ------------------------------ */
function navItems(role) {
  const items = [
    { key: "home", href: "home.html", label: "الرئيسية", icon: "home" },
    { key: "wallet", href: "wallet.html", label: "الرصيد", icon: "chart" },
    { key: "store", href: "store.html", label: "المتجر", icon: "book" },
    { key: "chats", href: "chats.html", label: "المحادثات", icon: "chat", badge: "chats" },
    { key: "friends", href: "chats.html#friends", label: role === "teacher" ? "المعلمين" : "الأصدقاء", icon: "friends" },
    { key: "manager", href: "manager.html", label: "لوحة المدير", icon: "shield", roles: ["manager"] },
    { key: "subscriptions", href: "subscriptions.html", label: "الاشتراكات", icon: "chart", roles: ["manager"] },
    { key: "teacher", href: "teacher.html", label: "لوحة المعلم", icon: "book", roles: ["teacher", "manager"] },
    { key: "student", href: "student.html", label: "لوحة الطالب", icon: "cap", roles: ["student", "teacher", "manager"] },
    { key: "parent", href: "parent.html", label: "لوحة ولي الأمر", icon: "users", roles: ["parent", "manager"] },
    { key: "profile", href: "profile.html", label: "ملفي الشخصي", icon: "user" },
    { key: "settings", href: "settings.html", label: "الإعدادات", icon: "settings" },
    { key: "support", href: "support.html", label: "الدعم الفني", icon: "help" },
    { key: "about", href: "about.html", label: "من نحن", icon: "info" }
  ];
  return items.filter((i) => !i.roles || i.roles.includes(role));
}

/**
 * يبني القائمة العلوية والجانبية.
 * @param {{active:string, profile:object, title:string, subtitle?:string}} opts
 */
/** تركيز وعزل وضع العرض بملء الشاشة. الدالة الراجعة تُحرر التركيز عند الإغلاق. */
export function focusLayer(layer, title, close) {
  const opener = document.activeElement;
  const siblings = [...document.body.children].filter((el) => el !== layer && !el.inert && !el.matches('script,style,.toasts'));
  siblings.forEach((el) => { el.inert = true; });
  layer.setAttribute("role", "dialog");
  layer.setAttribute("aria-modal", "true");
  layer.setAttribute("aria-label", title);
  const controls = () => [...layer.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),[tabindex="0"]')].filter((el) => el.getClientRects().length);
  const onKey = (e) => {
    if (e.key === "Escape") { e.preventDefault(); close(); return; }
    if (e.key !== "Tab") return;
    const items = controls(), first = items[0], last = items.at(-1);
    if (!items.includes(document.activeElement) || (e.shiftKey ? document.activeElement === first : document.activeElement === last)) {
      e.preventDefault();
      (e.shiftKey ? last : first)?.focus();
    }
  };
  layer.addEventListener("keydown", onKey);
  (controls()[0] || layer)?.focus();
  return () => {
    layer.removeEventListener("keydown", onKey);
    siblings.forEach((el) => { el.inert = false; });
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  };
}

function wireShellAccess() {
  const main = qs("main");
  if (main && !qs(".skip-link")) {
    if (!main.id) main.id = "main-content";
    main.tabIndex = -1;
    const skip = document.createElement("a");
    skip.className = "skip-link";
    skip.href = `#${main.id}`;
    skip.textContent = "انتقل للمحتوى";
    skip.addEventListener("click", (e) => {
      e.preventDefault();
      main.focus();
      main.scrollIntoView({ block: "start" });
    });
    document.body.prepend(skip);
  }

  qsa('[role="tablist"]').forEach((list, i) => {
    if (list.dataset.accessWired) return;
    list.dataset.accessWired = "true";
    if (!list.hasAttribute("aria-label") && !list.hasAttribute("aria-labelledby")) list.setAttribute("aria-label", "أقسام الصفحة");
    const tabs = qsa('[role="tab"][data-tab]', list);
    tabs.forEach((tab) => {
      const panel = document.getElementById(`tab-${tab.dataset.tab}`);
      if (!panel) return;
      if (!tab.id) tab.id = `section-tab-${i}-${tab.dataset.tab}`;
      tab.setAttribute("aria-controls", panel.id);
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", tab.id);
      panel.tabIndex = 0;
    });
    const sync = () => tabs.forEach((tab) => {
      const active = tab.classList.contains("is-active");
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    const observer = new MutationObserver(sync);
    tabs.forEach((tab) => observer.observe(tab, { attributes: true, attributeFilter: ["class"] }));
    list.addEventListener("keydown", (e) => {
      const from = tabs.indexOf(e.target);
      if (from < 0 || !tabs.length) return;
      const rtl = getComputedStyle(list).direction === "rtl";
      const offset = e.key === "ArrowRight" ? (rtl ? -1 : 1) : e.key === "ArrowLeft" ? (rtl ? 1 : -1) : 0;
      const index = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : offset ? (from + tabs.length + offset) % tabs.length : -1;
      if (index < 0) return;
      e.preventDefault();
      tabs[index].click();
      tabs[index].focus();
    });
    sync();
  });

  const modals = qsa(".modal");
  if (!modals.length || document.body.dataset.modalAccess) return;
  document.body.dataset.modalAccess = "true";
  let active = null;
  let opener = null;
  let trigger = null;
  let inertNodes = [];
  const controls = () => Array.from((active?.element || document).querySelectorAll(
    'button:not(:disabled), [href], input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]'
  )).filter((el) => el.getClientRects().length && !el.closest('[inert]'));
  document.addEventListener("click", (e) => {
    if (active && !active.element.contains(e.target)) return;
    trigger = e.target.closest('button,[href],[tabindex]') || document.activeElement;
  }, true);
  const syncModal = (entries) => {
    const opening = [...entries].reverse().map((entry) => entry.target).find((el) => !el.hidden);
    const element = opening || (active && !active.element.hidden ? active.element : [...modals].reverse().find((el) => !el.hidden));
    if (element === active?.element) return;
    inertNodes.forEach((el) => { el.inert = false; });
    inertNodes = [];
    const previous = active;
    const target = opener;
    active = element ? { element } : null;
    opener = element ? (trigger?.isConnected ? trigger : document.activeElement) : null;
    if (!element) {
      if (previous && target?.isConnected && target.getClientRects().length) target.focus({ preventScroll: true });
      return;
    }
    for (let node = element; node.parentElement && node !== document.body; node = node.parentElement) {
      [...node.parentElement.children].forEach((sibling) => {
        if (sibling !== node && !sibling.inert && !sibling.matches('script,style,.toasts')) { sibling.inert = true; inertNodes.push(sibling); }
      });
    }
    const dialog = element.querySelector('[role="dialog"]');
    if (!element.contains(document.activeElement)) {
      if (dialog) dialog.tabIndex = -1;
      (controls()[0] || dialog)?.focus();
    }
  };
  const observer = new MutationObserver(syncModal);
  modals.forEach((el) => observer.observe(el, { attributes: true, attributeFilter: ["hidden"] }));
  document.addEventListener("keydown", (e) => {
    if (!active || active.element.hidden) return;
    if (e.key === "Escape" && !e.defaultPrevented) {
      const close = active.element.querySelector('[data-close], #addCancel');
      if (close && !close.disabled) { e.preventDefault(); close.click(); }
    } else if (e.key === "Tab") {
      const items = controls();
      const first = items[0], last = items.at(-1);
      if (!items.length || !items.includes(document.activeElement) || (e.shiftKey ? document.activeElement === first : document.activeElement === last)) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
    }
  });
}

let disposeShellMenu = null;

export function renderShell({ active = "", profile, title = "", subtitle = "" }) {
  disposeShellMenu?.();
  const role = profile?.role || null;
  const name = profile?.profile?.fullName || profile?.meta?.username || "مستخدم";
  const roleText = role && ROLES[role] ? ROLES[role].label : "بانتظار الموافقة";

  const sidebar = qs("#sidebar");
  if (sidebar) {
    sidebar.innerHTML = `
      <div class="sidebar__brand">
        <div class="sidebar__logo">${esc((APP.shortName || APP.name || "من").slice(0, 2))}</div>
        <div>
          <div class="sidebar__name">${esc(APP.name)}</div>
          <div class="sidebar__role">${esc(roleText)}</div>
        </div>
      </div>
      <nav class="nav" aria-label="التنقل الرئيسي">
        <div class="nav__label">القائمة</div>
        ${navItems(role).map((i) => `
          <a href="${i.href}" class="${i.key === active ? "is-active" : ""}" ${i.key === active ? 'aria-current="page"' : ""}>
            ${icon(i.icon)}<span>${esc(i.label)}</span>
            ${i.badge ? `<span class="nav__badge" data-nav-badge="${i.badge}" hidden>0</span>` : ""}
          </a>`).join("")}
      </nav>
      <div class="sidebar__foot">
        <div class="sidebar__user">
          ${avatarHTML(profile)}
          <div class="sidebar__user-info">
            <div class="sidebar__user-name">${esc(name)}</div>
            <div class="sidebar__user-role">@${esc(profile?.meta?.username || "—")}</div>
          </div>
        </div>
        <button class="btn btn--ghost btn--sm btn--block" id="logoutBtn" type="button" data-logout style="margin-top:.5rem">
          ${icon("logout")} خروج
        </button>
      </div>`;
  }

  const topbar = qs("#topbar");
  if (topbar) {
    topbar.innerHTML = `
      <button class="iconbtn hamburger" id="menuBtn" type="button" aria-label="القائمة" aria-expanded="false" aria-controls="sidebar">${icon("menu")}</button>
      <div>
        <div class="topbar__title">${esc(title)}</div>
        ${subtitle ? `<div class="topbar__sub">${esc(subtitle)}</div>` : ""}
      </div>
      <div class="topbar__spacer"></div>
      <button class="iconbtn" type="button" data-theme-icon id="themeBtn" aria-label="تبديل الوضع الليلي"></button>`;
  }

  const menuButton = qs("#menuBtn");
  const mobile = window.matchMedia("(max-width: 1024px)");
  if (sidebar && menuButton) {
    const listeners = new AbortController();
    const on = { signal: listeners.signal };
    const home = document.createComment("sidebar position");
    sidebar.before(home);
    const originalSidebarStyle = sidebar.getAttribute("style");
    const overlay = document.createElement("div");
    overlay.className = "overlay";
    overlay.id = "overlay";
    overlay.hidden = true;
    overlay.setAttribute("aria-hidden", "true");
    document.body.appendChild(overlay);
    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "btn btn--ghost btn--sm sidebar__close";
    closeButton.innerHTML = `${icon("x")} إغلاق القائمة`;
    closeButton.hidden = true;
    sidebar.prepend(closeButton);
    let open = false;

    const style = (el, declarations) => Object.entries(declarations).forEach(([key, value]) => el.style.setProperty(key, value, "important"));
    const setExpanded = () => {
      sidebar.inert = mobile.matches && !open;
      menuButton.setAttribute("aria-expanded", String(open));
    };
    const openMenu = () => {
      if (open || !mobile.matches) return;
      open = true;
      // Put both elements in the same viewport stacking context, outside .app.
      document.body.appendChild(sidebar);
      document.body.classList.add("nav-open");
      overlay.hidden = false;
      sidebar.classList.add("is-open");
      sidebar.setAttribute("role", "dialog");
      sidebar.setAttribute("aria-modal", "true");
      sidebar.setAttribute("aria-label", "القائمة الرئيسية");
      closeButton.hidden = false;
      style(overlay, { display: "block", position: "fixed", inset: "0", "z-index": "1000", background: "var(--modal-scrim, rgba(8, 18, 28, .58))" });
      style(sidebar, { position: "fixed", "inset-block": "0", "inset-inline-start": "0", "inset-inline-end": "auto", width: "min(84vw, 280px)", height: "100%", transform: "translateX(0)", visibility: "visible", "z-index": "1001", "overflow-y": "auto", background: "var(--surface, #fff)" });
      setExpanded();
      closeButton.focus({ preventScroll: true });
    };
    const closeMenu = (restore = false) => {
      if (!open) { setExpanded(); return; }
      open = false;
      document.body.classList.remove("nav-open");
      sidebar.classList.remove("is-open");
      sidebar.removeAttribute("role");
      sidebar.removeAttribute("aria-modal");
      sidebar.removeAttribute("aria-label");
      if (originalSidebarStyle === null) sidebar.removeAttribute("style");
      else sidebar.setAttribute("style", originalSidebarStyle);
      overlay.removeAttribute("style");
      overlay.hidden = true;
      closeButton.hidden = true;
      home.after(sidebar);
      setExpanded();
      if (restore && mobile.matches) menuButton.focus({ preventScroll: true });
    };
    setExpanded();
    mobile.addEventListener("change", () => closeMenu(), on);
    menuButton.addEventListener("click", () => open ? closeMenu(true) : openMenu(), on);
    overlay.addEventListener("click", () => closeMenu(true), on);
    closeButton.addEventListener("click", () => closeMenu(true), on);
    sidebar.addEventListener("click", (e) => { if (e.target.closest("a")) closeMenu(); }, on);
    document.addEventListener("keydown", (e) => {
      if (!open || e.defaultPrevented) return;
      if (e.key === "Escape") { e.preventDefault(); closeMenu(true); return; }
      if (e.key !== "Tab") return;
      const controls = qsa("a[href], button:not(:disabled)", sidebar).filter((el) => el.getClientRects().length);
      const first = controls[0], last = controls.at(-1);
      if (!sidebar.contains(document.activeElement) || (e.shiftKey ? document.activeElement === first : document.activeElement === last)) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
    }, on);
    disposeShellMenu = () => {
      listeners.abort();
      closeMenu();
      sidebar.inert = false;
      overlay.remove();
      closeButton.remove();
      home.remove();
    };
  }
  wireShellAccess();
  if (role && !document.querySelector(".bottomnav")) {
    import("./bottomnav.js?v=20261219-1055").then(({ mountBottomNav }) => mountBottomNav(role)).catch((err) => console.warn(err));
  }

  qs("#themeBtn")?.addEventListener("click", toggleTheme);
  applyTheme(currentTheme());
}

/* ------------------------------ شاشات الحالة ------------------------------ */
/**
 * يستبدل محتوى الصفحة بشاشة توضيحية (بانتظار الموافقة / موقوف / بدون صلاحية).
 */
export function stateScreen({ iconName = "info", tone = "info", title, message, actions = "" }) {
  const page = qs("main.page") || qs("#page") || document.body;
  page.innerHTML = `
    <div class="card center" style="max-width:620px;margin:2rem auto;text-align:center;padding:2.4rem 1.4rem">
      <div class="stat__icon" style="margin:0 auto 1rem;width:56px;height:56px;border-radius:16px">${icon(iconName)}</div>
      <h1 style="font-size:1.3rem">${esc(title)}</h1>
      <p class="muted" style="max-width:44ch;margin:0 auto 1.2rem">${message}</p>
      <div class="row" style="justify-content:center">${actions}</div>
    </div>`;
}

/* ------------------------------ ربط أزرار إظهار كلمة المرور ------------------------------ */
export function wirePasswordToggles(root = document) {
  qsa("[data-toggle-password]", root).forEach((btn) => {
    btn.addEventListener("click", () => {
      const input = btn.closest(".input-group")?.querySelector("input");
      if (!input) return;
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.textContent = show ? "إخفاء" : "إظهار";
    });
  });
}

/* ------------------------------ تعبئة اسم المنصة ------------------------------ */
export function applyAppName() {
  qsa("[data-app-name]").forEach((el) => { el.textContent = APP.name; });
  qsa("[data-app-short]").forEach((el) => { el.textContent = APP.shortName; });
  qsa("[data-year]").forEach((el) => { el.textContent = APP.year; });
}

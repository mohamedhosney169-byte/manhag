/* ==========================================================================
   bottomnav.js — منيو سفلي ثابت للموبايل (زي التطبيقات)
   --------------------------------------------------------------------------
   يظهر على عرض 768px أو أقل بس. كل دور ليه 4 عناصر + "المزيد"
   اللي بيفتح شيت فيه باقي التابات، فمفيش تاب بيتوه.
   ========================================================================== */

import * as ui from "./ui.js";

const NAVS = {
  student: {
    items: [
      { tab: "classes", label: "الرئيسية", icon: "home" },
      { tab: "teachers", label: "المعلمين", icon: "cap" },
      { tab: "subs", label: "اشتراكاتي", icon: "chart" },
      { tab: "assignments", label: "واجباتي", icon: "book" }
    ]
  },
  teacher: {
    items: [
      { tab: "classes", label: "الرئيسية", icon: "home" },
      { tab: "courses", label: "كورساتي", icon: "book" },
      { tab: "students", label: "الطلاب", icon: "users" },
      { tab: "chat", label: "الدردشة", icon: "chat" }
    ]
  },
  parent: {
    items: [
      { tab: "overview", label: "الرئيسية", icon: "home" },
      { tab: "children", label: "أبنائي", icon: "users" },
      { tab: "follow", label: "المتابعة", icon: "chart" },
      { href: "chats.html", label: "المحادثات", icon: "chat" }
    ]
  },
  manager: {
    items: [
      { tab: "users", label: "المستخدمين", icon: "users" },
      { tab: "requests", label: "الطلبات", icon: "bell" },
      { tab: "withdrawals", label: "السحب", icon: "chart" },
      { tab: "courses", label: "الكورسات", icon: "book" }
    ]
  }
};

const ROUTES = {
  student: ["home.html", "student.html#teachers", "student.html#subs", "student.html#assignments"],
  teacher: ["home.html", "teacher.html#courses", "teacher.html#students", "chats.html"],
  manager: ["manager.html#users", "manager.html#requests", "manager.html#withdrawals", "manager.html#courses"],
  parent: ["home.html", "parent.html#children", "parent.html#follow", "chats.html"]
};

export function mountBottomNav(role, options = {}) {
  const cfg = NAVS[role];
  if (!cfg) return;
  if (document.querySelector(".bottomnav")) return;

  const pageName = location.pathname.split("/").pop();
  const local = !!options.sections || pageName === `${role}.html` && role !== "parent";
  const tabs = options.sections || [...document.querySelectorAll(".tab[data-tab]")].map((b) => ({
    id: b.dataset.tab,
    label: (b.textContent || "").trim()
  }));
  const items = local ? cfg.items.filter((i) => i.href || tabs.some((t) => t.id === i.tab))
    : cfg.items.map((i, idx) => ({ ...i, href: ROUTES[role][idx] }));
  const shown = new Set(items.filter((i) => !i.href).map((i) => i.tab));
  const primaryLinks = new Set(items.map((i) => i.href).filter(Boolean));
  const cleanLink = (a) => {
    const href = a.getAttribute("href");
    if (!href || !/^[a-z-]+\.html(?:#[a-z-]+)?$/.test(href)) return null;
    return { href, label: a.querySelector("span")?.textContent || a.textContent };
  };
  const otherLinks = options.links || [...document.querySelectorAll("#sidebar .nav a")]
    .map(cleanLink).filter((i) => i && !primaryLinks.has(i.href));
  const rest = [...tabs.filter((t) => !shown.has(t.id)), ...otherLinks];
  const isCurrent = (url) => {
    const [path, anchor] = url.split("#");
    const hash = location.hash.slice(1) || (pageName === "manager.html" ? "users" : "");
    if (path === "chats.html" && pageName === "chat.html" && !anchor) return true;
    return pageName === path && (anchor ? anchor === hash : !hash);
  };

  const nav = document.createElement("nav");
  nav.className = "bottomnav";
  nav.setAttribute("aria-label", "التنقل السريع");
  nav.innerHTML = `
    <div class="bottomnav__inner">
      ${items.map((i) => {
        const content = `<span class="bottomnav__icon">${ui.icon(i.icon)}</span><span class="bottomnav__label">${ui.esc(i.label)}</span>`;
        return i.href
          ? `<a class="bottomnav__item${isCurrent(i.href) ? " is-active" : ""}" href="${ui.esc(i.href)}"${isCurrent(i.href) ? ' aria-current="page"' : ""}>${content}</a>`
          : `<button class="bottomnav__item" type="button" data-bn-tab="${i.tab}" aria-label="${ui.esc(i.label)}">${content}</button>`;
      }).join("")}
      <button class="bottomnav__item" type="button" data-bn-more aria-label="المزيد" aria-expanded="false" aria-controls="bottomnav-more">
        <span class="bottomnav__icon">${ui.icon("menu")}</span>
        <span class="bottomnav__label">المزيد</span>
      </button>
    </div>`;

  const sheet = document.createElement("div");
  sheet.className = "bnsheet";
  sheet.id = "bottomnav-more";
  sheet.hidden = true;
  sheet.innerHTML = `
    <div class="bnsheet__backdrop" data-bn-close></div>
    <div class="bnsheet__panel" role="dialog" aria-modal="true" aria-label="باقي الأقسام">
      <div class="bnsheet__head">
        <strong>باقي الأقسام</strong>
        <button class="btn btn--ghost btn--sm" type="button" data-bn-close aria-label="إغلاق">${ui.icon("x")}</button>
      </div>
      <div class="bnsheet__grid">
        ${rest.map((t) => t.href
          ? `<a class="bnsheet__chip${isCurrent(t.href) ? " is-active" : ""}" href="${ui.esc(t.href)}"${isCurrent(t.href) ? ' aria-current="page"' : ""}>${ui.esc(t.label)}</a>`
          : `<button class="bnsheet__chip" type="button" data-bn-tab="${t.id}">${ui.esc(t.label)}</button>`).join("")}
      </div>
    </div>`;

  document.body.appendChild(nav);
  document.body.appendChild(sheet);
  document.body.classList.add("has-bottomnav");

  const moreButton = nav.querySelector("[data-bn-more]");
  const setActive = (id) => {
    const moreActive = !shown.has(id) && !nav.querySelector("a.is-active");
    moreButton.classList.toggle("is-active", moreActive);
    if (moreActive) moreButton.setAttribute("aria-current", options.sections ? "location" : "page");
    else moreButton.removeAttribute("aria-current");
    nav.querySelectorAll("[data-bn-tab]").forEach((b) => {
      const on = b.dataset.bnTab === id;
      b.classList.toggle("is-active", on);
      if (on) b.setAttribute("aria-current", options.sections ? "location" : "page");
      else b.removeAttribute("aria-current");
    });
    sheet.querySelectorAll("[data-bn-tab]").forEach((b) => b.classList.toggle("is-active", b.dataset.bnTab === id));
  };

  const closeSheet = () => {
    if (sheet.hidden) return;
    sheet.hidden = true;
    moreButton.setAttribute("aria-expanded", "false");
    moreButton.focus({ preventScroll: true });
  };

  const go = (id) => {
    if (options.onSection) {
      setActive(id);
      closeSheet();
      options.onSection(id);
      return;
    }
    const target = document.querySelector(`[data-tab="${id}"]`);
    if (!target) return;
    target.click();
    setActive(id);
    closeSheet();
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  nav.addEventListener("click", (e) => {
    const more = e.target.closest("[data-bn-more]");
    if (more) {
      if (!sheet.hidden) return closeSheet();
      sheet.hidden = false;
      more.setAttribute("aria-expanded", "true");
      sheet.querySelector(".bnsheet__chip.is-active, .bnsheet__head button")?.focus();
      return;
    }
    const b = e.target.closest("[data-bn-tab]");
    if (b) go(b.dataset.bnTab);
  });

  sheet.addEventListener("click", (e) => {
    if (e.target.closest("[data-bn-close]")) return closeSheet();
    const b = e.target.closest("[data-bn-tab]");
    if (b) go(b.dataset.bnTab);
  });

  document.addEventListener("keydown", (e) => {
    if (sheet.hidden) return;
    if (e.key === "Escape") { e.preventDefault(); closeSheet(); }
    if (e.key !== "Tab") return;
    const controls = [...sheet.querySelectorAll("button:not(:disabled),a[href]")];
    const first = controls[0], last = controls.at(-1);
    if (!sheet.contains(document.activeElement) || (e.shiftKey ? document.activeElement === first : document.activeElement === last)) {
      e.preventDefault();
      (e.shiftKey ? last : first)?.focus();
    }
  });
  window.matchMedia("(max-width: 768px)").addEventListener("change", (e) => { if (!e.matches) closeSheet(); });
  const buttons = [...document.querySelectorAll(".tab[data-tab]")];
  const sync = () => setActive(buttons.find((b) => b.classList.contains("is-active"))?.dataset.tab || tabs[0]?.id);
  const observer = new MutationObserver(sync);
  buttons.forEach((b) => observer.observe(b, { attributes: true, attributeFilter: ["class"] }));
  sync();
  return { setActive };
}

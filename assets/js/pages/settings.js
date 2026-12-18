/* صفحة الإعدادات: تفضيلات التنبيهات، المظهر، وأمان الحساب */
import { api, BACKEND_MODE } from "../backend.js";
import { ROLES } from "../config.js";
import { requireSession } from "../guard.js";
import * as ui from "../ui.js";

ui.initTheme();
ui.applyAppName();

const session = await requireSession({ allowPending: true });

if (session) {
  let { profile } = session;
  ui.renderShell({
    active: "settings",
    profile,
    title: "الإعدادات",
    subtitle: ROLES[profile.role]?.label || "بانتظار الموافقة"
  });

  const prefs = profile.prefs || {};
  const switches = {
    notifyEmail: ui.qs("#notifyEmail"),
    notifyPush: ui.qs("#notifyPush"),
    notifyAnnouncements: ui.qs("#notifyAnnouncements"),
    notifyGrades: ui.qs("#notifyGrades")
  };

  Object.entries(switches).forEach(([key, input]) => {
    input.checked = prefs[key] !== false;
    input.addEventListener("change", () => save({ [key]: input.checked }));
  });

  /* ------------------------------ المظهر ------------------------------ */
  const themeSelect = ui.qs("#themeSelect");
  themeSelect.value = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  themeSelect.addEventListener("change", () => {
    ui.applyTheme(themeSelect.value);
    save({ theme: themeSelect.value });
  });

  /* ------------------------------ الحفظ ------------------------------ */
  let saveTimer = null;
  async function save(patch) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        profile = await api.savePrefs(profile.meta.uid, patch);
        ui.toast("تم حفظ الإعدادات", "ok", 1800);
      } catch (err) {
        ui.toast(err.message || "تعذّر حفظ الإعدادات", "err");
      }
    }, 250);
  }

  /* ------------------------------ سجل الجلسات ------------------------------ */
  async function loadSessions() {
    const box = ui.qs("#sessionsList");
    if (!box) return;
    try {
      const list = await api.listSessions();
      box.innerHTML = list.length
        ? list.map((s) => `
            <div class="row row--between" style="border-bottom:1px solid var(--line);padding:.4rem 0">
              <div><strong class="small">${ui.esc(s.device || "جهاز")}</strong>
                <div class="tiny muted">${ui.fmtDateTime(s.createdAt)}${s.revokedAt ? " · مغلقة" : ""}</div></div>
              ${s.revokedAt ? "" : `<button class="btn btn--ghost btn--sm" type="button" data-revoke="${s.id}">إغلاق</button>`}
            </div>`).join("")
        : `<p class="small muted">مفيش جلسات مسجلة بعد.</p>`;
    } catch (err) {
      box.innerHTML = `<p class="small muted">${ui.esc(err.message || "تعذّر تحميل الجلسات")}</p>`;
    }
  }
  loadSessions();

  ui.qs("#clearSessionsBtn")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    ui.setBusy(btn, true, "بيتم المسح…");
    try {
      const res = await api.clearOldSessions();
      await loadSessions();
      ui.toast(res.deleted ? `تم مسح ${res.deleted} جلسة` : "مفيش جلسات قديمة", "ok");
    } catch (err) {
      ui.toast(err.message || "تعذّر المسح", "err");
    } finally { ui.setBusy(btn, false); }
  });

  document.addEventListener("click", async (e) => {
    const rv = e.target.closest("[data-revoke]");
    if (!rv) return;
    try {
      await api.revokeSession(rv.dataset.revoke);
      await loadSessions();
      ui.toast("تم إغلاق الجلسة", "ok", 1500);
    } catch (err) { ui.toast(err.message || "تعذّر الإغلاق", "err"); }
  });

  /* ------------------------------ تغيير كلمة المرور ------------------------------ */
  ui.qs("#resetPasswordBtn").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    ui.setBusy(btn, true, "بيتم الإرسال…");
    try {
      await api.sendPasswordReset(profile.meta.email);
      ui.toast(
        BACKEND_MODE === "demo"
          ? "في الوضع التجريبي مفيش إيميل بيتبعت فعليًا"
          : `بعتنالك لينك تغيير كلمة المرور على ${profile.meta.email}`,
        "ok", 6000
      );
    } catch (err) {
      ui.toast(err.message || "تعذّر إرسال اللينك", "err");
    } finally {
      ui.setBusy(btn, false);
    }
  });
}

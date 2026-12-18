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

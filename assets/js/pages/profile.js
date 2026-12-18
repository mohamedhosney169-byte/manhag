/* صفحة الملف الشخصي */
import { api } from "../backend.js";
import { ROLES } from "../config.js";
import { requireSession } from "../guard.js";
import * as ui from "../ui.js";

ui.initTheme();
ui.applyAppName();

const session = await requireSession({ allowPending: true });

if (session) {
  let { profile } = session;
  ui.renderShell({
    active: "profile",
    profile,
    title: "ملفي الشخصي",
    subtitle: ROLES[profile.role]?.label || "بانتظار الموافقة"
  });

  const form = ui.qs("#profileForm");
  const saveBtn = ui.qs("#saveBtn");
  const errorBox = ui.qs("#profileError");

  function paint() {
    ui.qs("#avatarSlot").innerHTML = ui.avatarHTML(profile, "lg");
    ui.qs("#nameSlot").textContent = profile.profile.fullName || profile.meta.username;
    ui.qs("#roleSlot").innerHTML = ui.roleBadge(profile.role);
    ui.qs("#statusSlot").innerHTML = ui.statusBadge(profile.status);
    ui.qs("#usernameSlot").textContent = `@${profile.meta.username}`;
    ui.qs("#emailSlot").textContent = profile.meta.email;
    ui.qs("#createdSlot").textContent = ui.fmtDate(profile.meta.createdAt);
    ui.qs("#pFullName").value = profile.profile.fullName || "";
    ui.qs("#pSpecialization").value = profile.profile.specialization || "";
    ui.qs("#pPhone").value = profile.profile.phone || "";
    ui.qs("#pPhoto").value = profile.profile.photoURL || "";
    ui.qs("#pBio").value = profile.profile.bio || "";
  }

  paint();

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    ui.showError(errorBox, "");

    const fullName = ui.qs("#pFullName").value.trim();
    if (fullName.length < 3) return ui.showError(errorBox, "اكتب الاسم الكامل (3 حروف على الأقل)");

    ui.setBusy(saveBtn, true, "بيتم الحفظ…");
    try {
      profile = await api.saveProfile(profile.meta.uid, {
        fullName,
        specialization: ui.qs("#pSpecialization").value.trim(),
        phone: ui.qs("#pPhone").value.trim(),
        bio: ui.qs("#pBio").value.trim(),
        photoURL: ui.qs("#pPhoto").value.trim()
      });
      paint();
      ui.renderShell({
        active: "profile",
        profile,
        title: "ملفي الشخصي",
        subtitle: ROLES[profile.role]?.label || "بانتظار الموافقة"
      });
      ui.toast("تم حفظ بياناتك", "ok");
    } catch (err) {
      ui.showError(errorBox, err.message || "تعذّر الحفظ");
    } finally {
      ui.setBusy(saveBtn, false);
    }
  });
}

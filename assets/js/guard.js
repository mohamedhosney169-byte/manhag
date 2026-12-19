/* ==========================================================================
   guard.js — حماية الصفحات
   --------------------------------------------------------------------------
   أي صفحة داخل app/ بتنادي requireSession() في أول سطر. الدالة بتتأكد إن
   فيه مستخدم داخل، وبتجيب ملفه، وبتوقف الحسابات الموقوفة، وبتتحقق من الدور
   لو الصفحة محتاجة دور معيّن.
   ========================================================================== */

import { api } from "./backend.js";
import { stateScreen } from "./ui.js";
import { mountBell } from "./notifications.js";

/** يخرج المستخدم ويرجّعه لصفحة الدخول */
export async function logout() {
  try { await api.signOut(); } catch (e) { console.warn(e); }
  location.replace("../index.html");
}

// أي زر فيه data-logout بيخرج المستخدم
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-logout]")) {
    e.preventDefault();
    logout();
  }
});

/**
 * @param {{roles?: string[]|null, allowPending?: boolean}} opts
 * @returns {Promise<{user:object, profile:object}|null>}
 */
export async function requireSession({ roles = null, allowPending = true } = {}) {
  const user = await api.ready();

  if (!user) {
    const next = encodeURIComponent(location.pathname.split("/").pop() + location.search);
    location.replace(`../index.html?next=${next}`);
    return null;
  }

  let profile = null;
  try {
    profile = await api.getProfile(user.uid);
  } catch (e) {
    console.error(e);
  }

  if (!profile) {
    stateScreen({
      iconName: "help",
      title: "ملفك الشخصي غير مكتمل",
      message: "الحساب موجود لكن مفيش بيانات ملف مرتبطة بيه. سجّل خروج وادخل تاني، ولو المشكلة فضلت كلّم المدير.",
      actions: `<button class="btn btn--primary" data-logout>خروج</button>`
    });
    return null;
  }

  try { mountBell(); } catch (e) { console.warn(e); }

  if (profile.status === "suspended") {
    stateScreen({
      iconName: "lock",
      tone: "danger",
      title: "الحساب موقوف",
      message: "تم إيقاف حسابك مؤقتًا. كلّم مدير المنصة عشان تعرف السبب وتعيد التفعيل.",
      actions: `<button class="btn btn--ghost" data-logout>خروج</button>`
    });
    return null;
  }

  if (!allowPending && profile.status === "pending") {
    stateScreen({
      iconName: "clock",
      tone: "warn",
      title: "حسابك بانتظار الموافقة",
      message: "طلبك وصل للمدير. أول ما يوافق على دورك هتقدر تستخدم الصفحة دي.",
      actions: `<a class="btn btn--primary" href="home.html">الرئيسية</a>`
    });
    return null;
  }

  if (roles && !roles.includes(profile.role)) {
    stateScreen({
      iconName: "lock",
      tone: "danger",
      title: "الصفحة دي للمدير فقط",
      message: "مالكش صلاحية تفتح الصفحة دي. لو محتاجها كلّم مدير المنصة.",
      actions: `<a class="btn btn--primary" href="home.html">رجوع للرئيسية</a>`
    });
    return null;
  }

  return { user, profile };
}

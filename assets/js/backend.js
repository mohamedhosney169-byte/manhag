/* ==========================================================================
   backend.js — الطبقة الوحيدة اللي بتتكلم مع قاعدة البيانات
   --------------------------------------------------------------------------
   كل صفحات الموقع بتنادي الدوال اللي هنا وبس. مفيش صفحة واحدة بتستورد
   Supabase أو أي مزوّد تاني مباشرة، فلو غيّرت قاعدة البيانات بعدين بتغيّر
   ملف واحد.

   إزاي بيتم الاختيار:
   • لو supabaseConfig.url و anonKey متعبّيين في config.js  →  الوضع الحقيقي
     (supabase-backend.js)
   • لو فاضيين  →  وضع تجريبي ببيانات وهمية في المتصفح (mock-backend.js)

   قائمة الدوال المطلوبة من أي مزوّد (العقد):
     ready()                                  → المستخدم الحالي أو null
     onAuthChange(cb)                         → متابعة تغيّر الجلسة
     signInWithPassword(identifier, password, remember)
     signInWithGoogle()                        → {redirected} أو {user, needsSignup}
     completeGoogleSignup({fullName, requestedRole, phone})
     register({fullName, username, email, password, requestedRole, phone})
     sendPasswordReset(email)
     signOut()
     getProfile(uid)                           → {meta, profile, role, status, requestedRole, prefs}
     saveProfile(uid, {fullName, phone, bio, photoURL})
     savePrefs(uid, prefs)
     listUsers()                               → [profile…]
     watchUsers(cb)                            → unsubscribe
     isUsernameAvailable(username)             → true/false
     createPerson({fullName, username, email, password, role, phone})
     setRole(uid, role)
     setStatus(uid, 'active'|'suspended'|'rejected')
     listRoleRequests()                        → [request…]
     watchRoleRequests(cb)                     → unsubscribe
     decideRoleRequest(uid, {approve, role})
     createTicket({subject, category, message})
   ========================================================================== */

import { supabaseConfig } from "./config.js";
import { createMockBackend } from "./mock-backend.js";

/** هل بيانات قاعدة البيانات متعبّية في config.js؟ */
export function isConfigured() {
  const url = String(supabaseConfig.url || "").trim();
  const key = String(supabaseConfig.anonKey || "").trim();
  return (
    /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) &&
    key.length > 40 &&
    !key.startsWith("PASTE") &&
    !key.startsWith("ضع")
  );
}

let backend = null;

if (isConfigured()) {
  try {
    const { createSupabaseBackend } = await import("./supabase-backend.js");
    backend = createSupabaseBackend(supabaseConfig);
  } catch (err) {
    console.error("[backend] تعذّر تحميل اتصال قاعدة البيانات، الموقع هيكمّل في وضع تجريبي:", err);
    backend = createMockBackend();
  }
} else {
  backend = createMockBackend();
}

export const api = backend;

/* الوضع الحالي: "live" (قاعدة بيانات حقيقية) أو "demo" (بيانات تجريبية) */
export const BACKEND_MODE = api.mode;

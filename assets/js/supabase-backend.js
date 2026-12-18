/* ==========================================================================
   supabase-backend.js — المحوّل الحقيقي لقاعدة بيانات Supabase
   --------------------------------------------------------------------------
   الملف ده بينفّذ نفس قائمة الدوال اللي في backend.js، وبس هو اللي بيعرف
   حاجة عن Supabase. لو حبيت تغيّر قاعدة البيانات بعدين، ده الملف الوحيد
   اللي بتستبدله.

   مكتبة Supabase بتتحمّل من CDN مباشرة — مفيش npm ولا build step.
   ========================================================================== */

import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/+esm";

const REMEMBER_KEY = "manhag_remember";

/* --------------------------------------------------------------------------
   تخزين الجلسة: لو المستخدم شال علامة "تفضلني داخل؟" بنخزّن الجلسة في
   sessionStorage (بتتمسح بقفل التاب) بدل localStorage.
   -------------------------------------------------------------------------- */
const flexibleStorage = {
  getItem(key) {
    return localStorage.getItem(key) ?? sessionStorage.getItem(key);
  },
  setItem(key, value) {
    const remember = localStorage.getItem(REMEMBER_KEY) !== "0";
    (remember ? localStorage : sessionStorage).setItem(key, value);
  },
  removeItem(key) {
    localStorage.removeItem(key);
    sessionStorage.removeItem(key);
  }
};

/* ------------------------------ ترجمة الأخطاء ------------------------------ */
function mapError(error) {
  const msg = String(error?.message || "");
  const code = String(error?.code || "");
  const map = [
    [/Invalid login credentials/i, "اسم المستخدم أو كلمة المرور غير صحيحة"],
    [/Email not confirmed/i, "لازم تأكّد بريدك الإلكتروني الأول. شوف الإيميل واضغط على لينك التأكيد."],
    [/User already registered|already been registered/i, "البريد الإلكتروني مستخدم بالفعل"],
    [/profiles_username_key|username_taken/i, "اسم المستخدم محجوز، جرّب اسم تاني"],
    [/Password should be at least/i, "كلمة المرور قصيرة (6 حروف على الأقل)"],
    [/Unable to validate email|invalid format/i, "البريد الإلكتروني غير صحيح"],
    [/row-level security/i, "مالكش صلاحية للخطوة دي"],
    [/JWT expired|invalid claim/i, "الجلسة انتهت، سجّل دخول تاني"],
    [/Failed to fetch|NetworkError/i, "مفيش اتصال بالإنترنت أو رابط قاعدة البيانات غلط"]
  ];
  for (const [re, ar] of map) {
    if (re.test(msg)) return new Error(ar);
  }
  const err = new Error(msg || "حصل خطأ غير متوقع");
  if (code) err.code = code;
  return err;
}

function fail(message) {
  return new Error(message);
}

/* ------------------------------ تحويل الصفوف ------------------------------ */
function toUser(user) {
  if (!user) return null;
  return {
    uid: user.id,
    email: user.email,
    displayName: user.user_metadata?.full_name || ""
  };
}

export function toProfile(row) {
  if (!row) return null;
  return {
    meta: {
      uid: row.id,
      username: row.username,
      email: row.email,
      createdAt: row.created_at ? new Date(row.created_at).getTime() : null
    },
    profile: {
      fullName: row.full_name || "",
      phone: row.phone || "",
      bio: row.bio || "",
      photoURL: row.photo_url || "",
      updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : null
    },
    role: row.role || null,
    status: row.status || "pending",
    requestedRole: row.requested_role || null,
    prefs: row.prefs || {}
  };
}

const DEFAULT_PREFS = {
  notifyEmail: true,
  notifyPush: false,
  notifyAnnouncements: true,
  notifyGrades: true,
  lang: "ar",
  theme: "light"
};

/* ========================================================================== */

export function createSupabaseBackend(config) {
  const url = String(config.url || "").trim().replace(/\/+$/, "");
  const anonKey = String(config.anonKey || "").trim();

  const client = createClient(url, anonKey, {
    auth: {
      storage: flexibleStorage,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: "pkce"
    }
  });

  const basePath = location.pathname.replace(/[^/]*$/, ""); // مجلد الموقع الحالي
  const loginUrl = `${location.origin}${basePath}index.html`;

  /* ------------------------------ قراءة الملف ------------------------------ */
  async function fetchProfile(id) {
    const { data, error } = await client
      .from("profiles")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (error) throw mapError(error);
    return toProfile(data);
  }

  async function fetchUsers() {
    const { data, error } = await client
      .from("profiles")
      .select("*")
      .order("full_name", { ascending: true });
    if (error) throw mapError(error);
    return (data || []).map(toProfile);
  }

  async function fetchRequests() {
    const { data, error } = await client
      .from("role_requests")
      .select("*")
      .eq("status", "pending")
      .order("created_at", { ascending: true });
    if (error) throw mapError(error);
    return (data || []).map((r) => ({
      uid: r.user_id,
      username: r.username,
      fullName: r.full_name,
      email: r.email,
      requestedRole: r.requested_role,
      status: r.status,
      createdAt: r.created_at ? new Date(r.created_at).getTime() : null
    }));
  }

  async function usernameAvailable(username) {
    const { data, error } = await client.rpc("username_available", { p_username: String(username || "").toLowerCase() });
    if (error) throw mapError(error);
    return data === true;
  }

  /* ------------------------------ الواجهة ------------------------------ */
  return {
    mode: "live",

    async ready() {
      const { data } = await client.auth.getSession();
      return toUser(data?.session?.user || null);
    },

    onAuthChange(cb) {
      const { data } = client.auth.onAuthStateChange((_event, session) => {
        cb(toUser(session?.user || null));
      });
      return () => data?.subscription?.unsubscribe?.();
    },

    currentUser() {
      // متزامن للقراءة السريعة فقط؛ المصدر الحقيقي هو ready()
      return null;
    },

    /* ------------------------------ الدخول ------------------------------ */
    async signInWithPassword(identifier, password, remember = true) {
      localStorage.setItem(REMEMBER_KEY, remember ? "1" : "0");

      let email = String(identifier || "").trim();
      if (!email.includes("@")) {
        const { data, error } = await client.rpc("email_for_username", {
          p_username: email.toLowerCase()
        });
        if (error) throw mapError(error);
        if (!data) throw fail("مفيش حساب باسم المستخدم ده");
        email = data;
      }

      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error) throw mapError(error);

      // الحساب الموقوف ماينفعش يكمّل
      const profile = await fetchProfile(data.user.id);
      if (profile && profile.status === "suspended") {
        await client.auth.signOut();
        throw fail("الحساب موقوف. كلّم مدير المنصة.");
      }
      return toUser(data.user);
    },

    async signInWithGoogle() {
      const { error } = await client.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: loginUrl }
      });
      if (error) throw mapError(error);
      return { redirected: true };
    },

    async completeGoogleSignup({ fullName, requestedRole, phone }) {
      const { data } = await client.auth.getSession();
      const user = data?.session?.user;
      if (!user) throw fail("الجلسة انتهت، جرّب تدخل بجوجل تاني");

      const base = String(user.email || "user")
        .split("@")[0].toLowerCase().replace(/[^a-z0-9._]/g, "").slice(0, 14) || "user";
      let username = base;
      let n = 1;
      while (!(await usernameAvailable(username))) {
        username = `${base}${++n}`;
        if (n > 60) throw fail("مش قادرين نولّد اسم مستخدم، جرّب طريقة تانية");
      }

      const { error } = await client.from("profiles").insert({
        id: user.id,
        username,
        email: user.email,
        full_name: fullName,
        phone: phone || null,
        role: null,
        status: "pending",
        requested_role: requestedRole,
        prefs: DEFAULT_PREFS
      });
      if (error) throw mapError(error);

      const { error: reqError } = await client.from("role_requests").insert({
        user_id: user.id,
        username,
        full_name: fullName,
        email: user.email,
        requested_role: requestedRole
      });
      if (reqError) console.warn("role_requests:", reqError.message);

      return fetchProfile(user.id);
    },

    /* ------------------------------ التسجيل ------------------------------ */
    async register({ fullName, username, email, password, requestedRole, phone }) {
      const uname = String(username || "").trim().toLowerCase();
      if (!(await usernameAvailable(uname))) throw fail("اسم المستخدم محجوز، جرّب اسم تاني");

      const { data, error } = await client.auth.signUp({
        email: String(email).trim().toLowerCase(),
        password,
        options: {
          data: {
            username: uname,
            full_name: fullName,
            phone: phone || "",
            requested_role: requestedRole
          },
          emailRedirectTo: loginUrl
        }
      });
      if (error) throw mapError(error);

      // لو تأكيد البريد مفعّل، مفيش جلسة لحد ما يضغط على اللينك
      if (!data.session) return { needsConfirmation: true };
      return toUser(data.user);
    },

    async sendPasswordReset(email) {
      const { error } = await client.auth.resetPasswordForEmail(String(email).trim().toLowerCase(), {
        redirectTo: loginUrl
      });
      if (error) throw mapError(error);
      return { sent: true };
    },

    async signOut() {
      await client.auth.signOut();
      localStorage.removeItem(REMEMBER_KEY);
    },

    /* ------------------------------ الملف والإعدادات ------------------------------ */
    async getProfile(id) {
      return fetchProfile(id);
    },

    async saveProfile(id, patch) {
      const { error } = await client
        .from("profiles")
        .update({
          full_name: patch.fullName,
          phone: patch.phone ?? null,
          bio: patch.bio ?? null,
          photo_url: patch.photoURL ?? null
        })
        .eq("id", id);
      if (error) throw mapError(error);
      return fetchProfile(id);
    },

    async savePrefs(id, prefs) {
      const current = await fetchProfile(id);
      const merged = { ...DEFAULT_PREFS, ...(current?.prefs || {}), ...prefs };
      const { error } = await client.from("profiles").update({ prefs: merged }).eq("id", id);
      if (error) throw mapError(error);
      return fetchProfile(id);
    },

    /* ------------------------------ إدارة المستخدمين ------------------------------ */
    listUsers: fetchUsers,

    watchUsers(cb) {
      fetchUsers().then(cb).catch((e) => console.error(e));
      const channel = client
        .channel("profiles-manager")
        .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, () => {
          fetchUsers().then(cb).catch((e) => console.error(e));
        })
        .subscribe();
      return () => { client.removeChannel(channel); };
    },

    isUsernameAvailable: usernameAvailable,

    /**
     * إنشاء حساب كامل بمعرّف المدير: بنستخدم عميل مؤقت (من غير حفظ جلسة)
     * عشان إنشاء الحساب مايغيّرش جلسة المدير نفسه.
     */
    async createPerson({ fullName, username, email, password, role, phone }) {
      const uname = String(username || "").trim().toLowerCase();
      if (!(await usernameAvailable(uname))) throw fail("اسم المستخدم محجوز، جرّب اسم تاني");

      const temp = createClient(url, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
      });

      const { data, error } = await temp.auth.signUp({
        email: String(email).trim().toLowerCase(),
        password,
        options: {
          data: {
            username: uname,
            full_name: fullName,
            phone: phone || "",
            requested_role: role
          }
        }
      });
      if (error) throw mapError(error);
      try { await temp.auth.signOut(); } catch (e) { /* تجاهل */ }

      const newId = data?.user?.id;
      if (!newId) throw fail("الحساب اتعمل، بس محتاج تأكيد بريد. اقفل تأكيد البريد من إعدادات سوبابيز.");

      const { error: upError } = await client
        .from("profiles")
        .update({ role, status: "active", requested_role: null })
        .eq("id", newId);
      if (upError) throw mapError(upError);

      await client.from("role_requests").delete().eq("user_id", newId);

      return fetchProfile(newId);
    },

    async setRole(id, role) {
      const { data: current } = await client.from("profiles").select("status").eq("id", id).maybeSingle();
      const patch = { role, requested_role: null };
      if (!current || current.status === "pending") patch.status = "active";
      const { error } = await client.from("profiles").update(patch).eq("id", id);
      if (error) throw mapError(error);
      await client.from("role_requests").update({ status: "approved" }).eq("user_id", id);
      return fetchProfile(id);
    },

    async setStatus(id, status) {
      const { error } = await client.from("profiles").update({ status }).eq("id", id);
      if (error) throw mapError(error);
      return fetchProfile(id);
    },

    /* ------------------------------ طلبات الانضمام ------------------------------ */
    listRoleRequests: fetchRequests,

    watchRoleRequests(cb) {
      fetchRequests().then(cb).catch((e) => console.error(e));
      const channel = client
        .channel("requests-manager")
        .on("postgres_changes", { event: "*", schema: "public", table: "role_requests" }, () => {
          fetchRequests().then(cb).catch((e) => console.error(e));
        })
        .subscribe();
      return () => { client.removeChannel(channel); };
    },

    async decideRoleRequest(id, { approve, role }) {
      if (approve) return this.setRole(id, role);
      const { error } = await client.from("profiles").update({ status: "rejected" }).eq("id", id);
      if (error) throw mapError(error);
      await client.from("role_requests").update({ status: "rejected" }).eq("user_id", id);
      return fetchProfile(id);
    },

    /* ------------------------------ الخطط والعروض ------------------------------ */
    async getSettings() {
      const { data, error } = await client.from("platform_settings").select("*").eq("id", true).maybeSingle();
      if (error) throw mapError(error);
      return {
        freeMode: data?.free_mode ?? false,
        freeModeNote: data?.free_mode_note || "",
        updatedAt: data?.updated_at ? new Date(data.updated_at).getTime() : null
      };
    },

    async saveSettings(patch) {
      const { data: session } = await client.auth.getSession();
      // الصف الوحيد (id = true) بيتعمل تلقائي من schema.sql، فالتحديث هنا update
      // مش upsert: الجدول مفيهوش INSERT policy للمستخدم العادي.
      const { error } = await client
        .from("platform_settings")
        .update({
          free_mode: !!patch.freeMode,
          free_mode_note: patch.freeModeNote ?? null,
          updated_at: new Date().toISOString(),
          updated_by: session?.session?.user?.id || null
        })
        .eq("id", true);
      if (error) throw mapError(error);
      return this.getSettings();
    },

    async listPlans() {
      const { data, error } = await client.from("plans").select("*").order("sort_order", { ascending: true });
      if (error) throw mapError(error);
      return (data || []).map((p) => ({
        id: p.id, name: p.name, description: p.description || "", price: Number(p.price),
        currency: p.currency, period: p.period, isActive: p.is_active,
        sortOrder: p.sort_order, createdAt: p.created_at ? new Date(p.created_at).getTime() : null
      }));
    },

    async savePlan(plan) {
      const row = {
        name: plan.name,
        description: plan.description || null,
        price: Number(plan.price || 0),
        currency: plan.currency || "EGP",
        period: plan.period || "monthly",
        is_active: plan.isActive !== false,
        sort_order: Number(plan.sortOrder || 0)
      };
      if (plan.id) {
        const { error } = await client.from("plans").update(row).eq("id", plan.id);
        if (error) throw mapError(error);
        return plan.id;
      }
      const { data, error } = await client.from("plans").insert(row).select("id").single();
      if (error) throw mapError(error);
      return data.id;
    },

    async setPlanActive(id, isActive) {
      const { error } = await client.from("plans").update({ is_active: !!isActive }).eq("id", id);
      if (error) throw mapError(error);
      return { id, isActive: !!isActive };
    },

    async listOffers() {
      const { data, error } = await client.from("offers").select("*").order("starts_on", { ascending: false });
      if (error) throw mapError(error);
      return (data || []).map((o) => ({
        id: o.id, planId: o.plan_id, title: o.title, discountType: o.discount_type,
        discountValue: Number(o.discount_value), startsOn: o.starts_on, endsOn: o.ends_on,
        isActive: o.is_active, createdAt: o.created_at ? new Date(o.created_at).getTime() : null
      }));
    },

    async saveOffer(offer) {
      const row = {
        plan_id: offer.planId || null,
        title: offer.title,
        discount_type: offer.discountType || "percent",
        discount_value: Number(offer.discountValue || 0),
        starts_on: offer.startsOn,
        ends_on: offer.endsOn,
        is_active: offer.isActive !== false
      };
      if (offer.id) {
        const { error } = await client.from("offers").update(row).eq("id", offer.id);
        if (error) throw mapError(error);
        return offer.id;
      }
      const { data, error } = await client.from("offers").insert(row).select("id").single();
      if (error) throw mapError(error);
      return data.id;
    },

    async setOfferActive(id, isActive) {
      const { error } = await client.from("offers").update({ is_active: !!isActive }).eq("id", id);
      if (error) throw mapError(error);
      return { id, isActive: !!isActive };
    },

    /* ------------------------------ الاشتراكات ------------------------------ */
    async listSubscriptions() {
      const { data, error } = await client.from("subscriptions").select("*").order("created_at", { ascending: false });
      if (error) throw mapError(error);
      return (data || []).map((s) => ({
        id: s.id, userId: s.user_id, planId: s.plan_id, planName: s.plan_name,
        period: s.period, startsOn: s.starts_on, endsOn: s.ends_on,
        listPrice: Number(s.list_price), discountAmount: Number(s.discount_amount),
        paidAmount: Number(s.paid_amount), currency: s.currency,
        offerId: s.offer_id, offerTitle: s.offer_title, source: s.source,
        status: s.status, note: s.note || "",
        createdAt: s.created_at ? new Date(s.created_at).getTime() : null
      }));
    },

    async activateSubscription(payload) {
      const { data: session } = await client.auth.getSession();
      const plan = payload.planId
        ? (await client.from("plans").select("name,period,currency").eq("id", payload.planId).maybeSingle()).data
        : null;

      const { data, error } = await client.from("subscriptions").insert({
        user_id: payload.userId,
        plan_id: payload.planId || null,
        plan_name: plan?.name || payload.planName || "اشتراك",
        period: plan?.period || payload.period || "monthly",
        starts_on: payload.startsOn,
        ends_on: payload.endsOn,
        list_price: Number(payload.listPrice || 0),
        discount_amount: Number(payload.discountAmount || 0),
        paid_amount: Number(payload.paidAmount || 0),
        currency: plan?.currency || "EGP",
        offer_id: payload.offerId || null,
        offer_title: payload.offerTitle || null,
        source: "manual",
        status: "active",
        note: payload.note || null,
        created_by: session?.session?.user?.id || null
      }).select("id").single();
      if (error) throw mapError(error);
      return { id: data.id };
    },

    async cancelSubscription(id) {
      const { error } = await client.from("subscriptions").update({ status: "cancelled" }).eq("id", id);
      if (error) throw mapError(error);
      return { id, status: "cancelled" };
    },

    /* ------------------------------ الدعم الفني ------------------------------ */
    async createTicket({ subject, category, message }) {
      const { data: session } = await client.auth.getSession();
      const uid = session?.session?.user?.id;
      if (!uid) throw fail("لازم تسجّل دخول الأول");
      const { data, error } = await client
        .from("support_tickets")
        .insert({ user_id: uid, subject, category: category || "عام", message })
        .select("id")
        .single();
      if (error) throw mapError(error);
      return { id: data.id };
    }
  };
}

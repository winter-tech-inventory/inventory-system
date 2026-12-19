import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function respond(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" },
  });
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return respond(405, { error: "รองรับเฉพาะคำขอ POST" });
  }

  const projectUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authorization = request.headers.get("Authorization");
  if (!projectUrl || !anonKey || !serviceRoleKey || !authorization) {
    return respond(500, { error: "ระบบเชิญผู้ใช้ยังตั้งค่าไม่ครบ" });
  }

  const callerClient = createClient(projectUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: callerData, error: callerError } = await callerClient.auth.getUser();
  if (callerError || !callerData.user) {
    return respond(401, { error: "กรุณาเข้าสู่ระบบใหม่" });
  }

  const { data: isAdmin, error: permissionError } = await callerClient.rpc("inventory_is_admin");
  if (permissionError || isAdmin !== true) {
    return respond(403, { error: "เฉพาะผู้ดูแลระบบเท่านั้นที่เชิญผู้ใช้ได้" });
  }

  let payload: Record<string, unknown>;
  try {
    const body: unknown = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return respond(400, { error: "ข้อมูลคำเชิญไม่ถูกต้อง" });
    }
    payload = body as Record<string, unknown>;
  } catch {
    return respond(400, { error: "ข้อมูลคำเชิญไม่ถูกต้อง" });
  }

  const email = String(payload.email ?? "").trim().toLowerCase();
  const username = String(payload.username ?? "").trim();
  const fullName = String(payload.full_name ?? "").trim();
  const role = String(payload.role ?? "").trim().toLowerCase();
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    || username.length < 3
    || !fullName
    || !["admin", "user"].includes(role)
  ) {
    return respond(400, { error: "กรุณาตรวจสอบอีเมล Username ชื่อ และสิทธิ์" });
  }

  const adminClient = createClient(projectUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: existingUser, error: lookupError } = await adminClient
    .from("users")
    .select("user_id")
    .eq("username", username)
    .maybeSingle();
  if (lookupError) {
    console.error("Could not check requested username:", lookupError.message);
    return respond(500, { error: "ตรวจสอบ Username ไม่สำเร็จ" });
  }
  if (existingUser) {
    return respond(409, { error: "Username นี้ถูกใช้งานแล้ว" });
  }

  const { data: inviteData, error: inviteError } = await adminClient.auth.admin.inviteUserByEmail(email);
  if (inviteError || !inviteData.user) {
    return respond(400, {
      error: inviteError?.message || "ส่งคำเชิญไม่สำเร็จ",
    });
  }

  const { data: appUserId, error: linkError } = await adminClient.rpc("inventory_admin_create_app_user", {
    p_auth_user_id: inviteData.user.id,
    p_username: username,
    p_full_name: fullName,
    p_role: role,
  });
  if (linkError) {
    const { error: cleanupError } = await adminClient.auth.admin.deleteUser(inviteData.user.id);
    if (cleanupError) {
      console.error("Could not remove unlinked invited Auth user:", cleanupError.message);
      return respond(500, {
        error: "เชิญผู้ใช้ไม่สำเร็จ และล้างบัญชี Auth ที่ยังไม่ผูกไม่สำเร็จ กรุณาติดต่อผู้ดูแลระบบ",
      });
    }
    return respond(400, { error: linkError.message });
  }

  return respond(201, { user_id: appUserId, message: "ส่งคำเชิญผู้ใช้เรียบร้อยแล้ว" });
});

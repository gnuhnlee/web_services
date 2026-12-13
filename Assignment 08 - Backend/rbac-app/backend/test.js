const BASE = process.env.BASE_URL || "http://localhost:3001/api/v1";
const ACCOUNTS = {
  admin: [process.env.ADMIN_EMAIL || "<MSSV>@sis.hust.edu.vn", process.env.ADMIN_PASSWORD || "Admin@2026"],
  manager: [process.env.MANAGER_EMAIL || "thanhvien1@sis.hust.edu.vn", process.env.MANAGER_PASSWORD || "Member@2026"],
  auditor: [process.env.AUDITOR_EMAIL || "kiemtoan1@sis.hust.edu.vn", process.env.AUDITOR_PASSWORD || "Audit@2026"],
  member: [process.env.MEMBER_EMAIL || "thanhvien2@sis.hust.edu.vn", process.env.MEMBER_PASSWORD || "Member@2026"],
};
const CUSTOM_ROLE_CODE = process.env.CUSTOM_ROLE_CODE || "tro-giang";

async function call(method, path, { token, body, raw, headers } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined || raw !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  return { status: res.status, json, headers: res.headers };
}

const login = async (email, password) => {
  const r = await call("POST", "/auth/tokens", { body: { grantType: "password", email, password } });
  return { ...r, token: r.json && r.json.accessToken };
};

let passed = 0, failed = 0;
function check(name, cond, info) {
  if (cond) { passed++; console.log(`PASS  ${name}`); }
  else { failed++; console.log(`FAIL  ${name}  ${info ? JSON.stringify(info) : ""}`); }
}
const err = (r, status, code) => r.status === status && r.json && r.json.error && r.json.error.code === code;

(async () => {
  const tokens = {};
  for (const [k, [e, p]] of Object.entries(ACCOUNTS)) {
    const r = await login(e, p);
    if (!r.token) { console.error(`Không đăng nhập được ${k} (${e}):`, r.status, r.json); process.exit(1); }
    tokens[k] = r.token;
  }
  const rolesRes = await call("GET", "/roles?limit=100", { token: tokens.admin });
  const roleId = Object.fromEntries(rolesRes.json.data.map((r) => [r.code, r.id]));
  const usersRes = await call("GET", "/users?limit=100", { token: tokens.admin });
  const userId = Object.fromEntries(usersRes.json.data.map((u) => [u.email, u.id]));
  const managerId = userId[ACCOUNTS.manager[0]];
  const stamp = Date.now();
  const keyword = ACCOUNTS.manager[0].split("@")[0].slice(0, 3).toLowerCase();
  for (const code of ["super-admin", "user-manager", "auditor", "member", CUSTOM_ROLE_CODE]) {
    if (!roleId[code]) { console.error(`Không tìm thấy role '${code}'. Kiểm tra seed hoặc đặt CUSTOM_ROLE_CODE.`); process.exit(1); }
  }

  let r = await call("GET", "/users");
  check("T01 GET /users không token -> 401 UNAUTHENTICATED", err(r, 401, "UNAUTHENTICATED"), r.json);

  r = await call("GET", "/users", { token: tokens.member });
  check("T02 GET /users member -> 403 FORBIDDEN", err(r, 403, "FORBIDDEN"), r.json);

  r = await call("GET", "/users?page=2&limit=3&sort=fullName", { token: tokens.auditor });
  check("T03 phân trang + sort -> 200, meta đúng", r.status === 200 && r.json.meta.page === 2 && r.json.meta.limit === 3 && r.json.data.length <= 3, r.json);

  r = await call("GET", `/users?q=${keyword}&status=active`, { token: tokens.auditor });
  check("T04 q + status -> 200, chỉ bản ghi khớp", r.status === 200 && r.json.data.length > 0 && r.json.data.every((u) => u.status === "active" && (u.email + u.fullName).toLowerCase().includes(keyword)), r.json);

  r = await call("GET", "/users?limit=500", { token: tokens.auditor });
  check("T05 limit=500 -> 400 INVALID_QUERY_PARAMETER", err(r, 400, "INVALID_QUERY_PARAMETER"), r.json);

  const newEmail = `test.${stamp}@sis.hust.edu.vn`;
  r = await call("POST", "/users", { token: tokens.manager, body: { email: newEmail, fullName: "Người Dùng Test", phone: "+84901112233", password: "Init@2026", roleIds: [roleId["member"]] } });
  const newId = r.json && r.json.id;
  check("T06 POST /users hợp lệ -> 201, Location, không passwordHash", r.status === 201 && (r.headers.get("location") || "").endsWith(`/users/${newId}`) && !("passwordHash" in r.json), { status: r.status, body: r.json });

  r = await call("POST", "/users", { token: tokens.manager, body: { email: newEmail, fullName: "Trùng Email", password: "Init@2026" } });
  check("T07 trùng email -> 409 EMAIL_ALREADY_EXISTS", err(r, 409, "EMAIL_ALREADY_EXISTS"), r.json);

  r = await call("POST", "/users", { token: tokens.manager, body: { email: `weak.${stamp}@sis.hust.edu.vn`, fullName: "Mật Khẩu Yếu", password: "123" } });
  check("T08 mật khẩu yếu -> 400 WEAK_PASSWORD", r.status === 400 && r.json.error.details.some((d) => d.issue === "WEAK_PASSWORD"), r.json);

  r = await call("POST", "/users", { token: tokens.manager, body: { email: `esc.${stamp}@sis.hust.edu.vn`, fullName: "Leo Thang", password: "Init@2026", roleIds: [roleId["super-admin"]] } });
  check("T09 roleIds super-admin -> 403 PRIVILEGE_ESCALATION", err(r, 403, "PRIVILEGE_ESCALATION"), r.json);

  r = await call("PATCH", `/users/${newId}`, { token: tokens.manager, body: { phone: "+84911222333" } });
  check("T10 PATCH phone -> 200, trường khác giữ nguyên", r.status === 200 && r.json.phone === "+84911222333" && r.json.fullName === "Người Dùng Test" && r.json.email === newEmail, r.json);

  r = await call("PATCH", `/users/${newId}`, { token: tokens.manager, body: { roles: [roleId["member"]] } });
  check("T11 PATCH roles -> 400 FIELD_NOT_ALLOWED", r.status === 400 && r.json.error.details.some((d) => d.issue === "FIELD_NOT_ALLOWED"), r.json);

  r = await call("PATCH", `/users/${managerId}`, { token: tokens.manager, body: { status: "locked" } });
  check("T12 tự khóa mình -> 403 SELF_ACTION_FORBIDDEN", err(r, 403, "SELF_ACTION_FORBIDDEN"), r.json);

  const r1 = await call("PUT", `/users/${newId}/roles/${roleId["auditor"]}`, { token: tokens.manager });
  const r2 = await call("PUT", `/users/${newId}/roles/${roleId["auditor"]}`, { token: tokens.manager });
  const list = await call("GET", `/users/${newId}/roles`, { token: tokens.manager });
  check("T13 PUT gán role 2 lần -> 204, 204, không trùng", r1.status === 204 && r2.status === 204 && list.json.data.filter((x) => x.code === "auditor").length === 1, { r1: r1.status, r2: r2.status, list: list.json });

  r = await call("PUT", `/users/${newId}/roles/${roleId["super-admin"]}`, { token: tokens.manager });
  check("T14 PUT super-admin bằng user-manager -> 403 PRIVILEGE_ESCALATION", err(r, 403, "PRIVILEGE_ESCALATION"), r.json);

  const tmpEmail = `tmp.${stamp}@sis.hust.edu.vn`;
  const tmp = await call("POST", "/users", { token: tokens.admin, body: { email: tmpEmail, fullName: "Người Tạm Thời", password: "Init@2026", roleIds: [roleId["user-manager"]] } });
  const tmpLogin = await login(tmpEmail, "Init@2026");
  const before = await call("GET", "/users", { token: tmpLogin.token });
  const rm = await call("DELETE", `/users/${tmp.json.id}/roles/${roleId["user-manager"]}`, { token: tokens.admin });
  const after = await call("GET", "/users", { token: tmpLogin.token });
  check("T15 gỡ role -> token cũ bị 403 ngay", before.status === 200 && rm.status === 204 && err(after, 403, "FORBIDDEN"), { before: before.status, rm: rm.status, after: after.json });

  r = await call("DELETE", `/users/${newId}`, { token: tokens.manager });
  check("T16 DELETE bằng user-manager -> 403 FORBIDDEN", err(r, 403, "FORBIDDEN"), r.json);

  const del = await call("DELETE", `/users/${newId}`, { token: tokens.admin });
  const getAfter = await call("GET", `/users/${newId}`, { token: tokens.admin });
  const loginAfter = await login(newEmail, "Init@2026");
  check("T17 xóa mềm -> 204, GET 404, đăng nhập 401", del.status === 204 && err(getAfter, 404, "USER_NOT_FOUND") && loginAfter.status === 401, { del: del.status, get: getAfter.status, login: loginAfter.status });

  r = await call("GET", "/users/abc", { token: tokens.admin });
  check("T18 GET /users/abc -> 404 USER_NOT_FOUND", err(r, 404, "USER_NOT_FOUND"), r.json);

  r = await call("POST", "/roles", { token: tokens.admin, body: { code: "super-admin", name: "Trùng mã", permissions: [] } });
  check("T19 POST /roles mã trùng -> 409 ROLE_CODE_EXISTS", err(r, 409, "ROLE_CODE_EXISTS"), r.json);

  r = await call("PUT", `/roles/${roleId["member"]}/permissions`, { token: tokens.admin, body: { permissions: ["users:read"] } });
  check("T20 sửa quyền role hệ thống -> 409 SYSTEM_ROLE_PROTECTED", err(r, 409, "SYSTEM_ROLE_PROTECTED"), r.json);

  r = await call("DELETE", `/roles/${roleId[CUSTOM_ROLE_CODE]}`, { token: tokens.admin });
  check("T21 xóa role đang dùng -> 409 ROLE_IN_USE", err(r, 409, "ROLE_IN_USE"), r.json);

  r = await call("PUT", `/roles/${roleId[CUSTOM_ROLE_CODE]}/permissions`, { token: tokens.admin, body: { permissions: ["users:fly"] } });
  check("T22 quyền không tồn tại -> 400 PERMISSION_NOT_FOUND", err(r, 400, "PERMISSION_NOT_FOUND"), r.json);

  r = await call("GET", "/users", { token: tokens.member, headers: { "X-User-Role": "admin" } });
  check("T23 header X-User-Role tự đặt -> vẫn 403", err(r, 403, "FORBIDDEN"), r.json);

  r = await call("POST", "/users", { token: tokens.manager, raw: "{ email: " });
  check("T24 JSON hỏng -> 400 MALFORMED_JSON", err(r, 400, "MALFORMED_JSON"), r.json);

  console.log(`\nKết quả: ${passed} đạt, ${failed} lỗi.`);
  process.exit(failed ? 1 : 0);
})();

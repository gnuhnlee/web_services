const express = require("express");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const Role = require("../models/Role");
const { authenticate, requirePermission } = require("../middleware/auth");
const { missingPermissions, isLastSuperAdmin } = require("../utils/rbac");
const {
  fail,
  detail,
  notAllowedFields,
  isObjectId,
  parsePaging,
  parseSort,
  escapeRegex,
  pageMeta,
  userView,
  roleSummary,
} = require("../utils/http");

const router = express.Router();

router.use(authenticate);

async function loadUser(req, res, next) {
  const { userId } = req.params;
  const user = isObjectId(userId)
    ? await User.findOne({ _id: userId, status: { $ne: "deleted" } }).populate(
        "roles"
      )
    : null;

  if (!user) {
    return fail(res, 404, "USER_NOT_FOUND", "Không tìm thấy người dùng.");
  }

  req.target = user;
  next();
}

async function loadRole(req, res, next) {
  const { roleId } = req.params;
  const role = isObjectId(roleId) ? await Role.findById(roleId) : null;
  if (!role) return fail(res, 404, "ROLE_NOT_FOUND", "Không tìm thấy vai trò.");
  req.role = role;
  next();
}

const isSelf = (req) => String(req.target._id) === String(req.user._id);

router.get("/", requirePermission("users:read"), async (req, res) => {
  const q = req.query;
  const details = [];

  const { page, limit } = parsePaging(q, details);
  const sort = parseSort(
    q.sort || "-createdAt",
    ["fullName", "email", "createdAt", "lastLoginAt"],
    details
  );

  if (q.status && !["active", "locked"].includes(q.status)) {
    details.push(
      detail("status", "INVALID_VALUE", "status phải là active hoặc locked.")
    );
  }

  if (q.roleId !== undefined && !isObjectId(q.roleId))
    details.push(detail("roleId", "INVALID_VALUE", "roleId phải là ObjectId hợp lệ."));
  if (q.q !== undefined && String(q.q).trim().length < 2)
    details.push(detail("q", "TOO_SHORT", "Từ khóa tìm kiếm phải có ít nhất 2 ký tự."));

  if (details.length) {
    return fail(
      res,
      400,
      "INVALID_QUERY_PARAMETER",
      "Tham số truy vấn không hợp lệ.",
      details
    );
  }

  const filter = { status: q.status || { $ne: "deleted" } };
  if (q.roleId) filter.roles = q.roleId;
  if (q.q) {
    const re = { $regex: escapeRegex(String(q.q).trim()), $options: "i" };
    filter.$or = [{ fullName: re }, { email: re }];
  }

  const [items, totalItems] = await Promise.all([
    User.find(filter)
      .sort({ ...sort, _id: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("roles"),
    User.countDocuments(filter),
  ]);

  res.json({ data: items.map(userView), meta: pageMeta(page, limit, totalItems) });
});

const PASSWORD_RE = /^(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

router.post("/", requirePermission("users:create"), async (req, res) => {
  const body = req.body || {};

  const details = notAllowedFields(body, [
    "email",
    "fullName",
    "phone",
    "password",
    "roleIds",
  ]);

  if (!body.password) {
    details.push(detail("password", "REQUIRED", "Mật khẩu không được để trống."));
  } else if (!PASSWORD_RE.test(body.password)) {
    details.push(
      detail(
        "password",
        "WEAK_PASSWORD",
        "Mật khẩu tối thiểu 8 ký tự, có chữ hoa, chữ số và ký tự đặc biệt."
      )
    );
  }

  if (body.roleIds !== undefined) {
    if (!Array.isArray(body.roleIds))
      details.push(detail("roleIds", "INVALID_TYPE", "roleIds phải là mảng id vai trò."));
    else if (!body.roleIds.every((id) => isObjectId(id)))
      details.push(detail("roleIds", "INVALID_VALUE", "roleIds chứa id không phải ObjectId hợp lệ."));
  }
  if (details.length) {
    return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
  }

  let roles = [];
  const roleIds = [...new Set(body.roleIds || [])];
  if (roleIds.length) {
    if (!req.permissions.has("roles:assign")) {
      return fail(
        res,
        403,
        "FORBIDDEN",
        "Gán role khi tạo người dùng cần quyền roles:assign."
      );
    }

    roles = await Role.find({ _id: { $in: roleIds } });
    if (roles.length !== roleIds.length) {
      return fail(
        res,
        400,
        "ROLE_NOT_FOUND",
        "Có role không tồn tại trong roleIds."
      );
    }

    const missing = missingPermissions(
      roles.flatMap((r) => r.permissions),
      req.permissions
    );
    if (missing.length)
      return fail(
        res,
        403,
        "PRIVILEGE_ESCALATION",
        `Không thể gán vai trò có quyền mà bạn không có: ${missing.join(", ")}.`
      );
  } else {
    roles = await Role.find({ code: "member" });
  }

  if (
    body.email &&
    (await User.exists({ email: String(body.email).trim().toLowerCase() }))
  ) {
    return fail(res, 409, "EMAIL_ALREADY_EXISTS", "Email đã được sử dụng.");
  }

  const user = await User.create({
    email: body.email,
    fullName: body.fullName,
    phone: body.phone ?? null,
    passwordHash: await bcrypt.hash(body.password, 10),
    roles: roles.map((r) => r._id),
  });

  await user.populate("roles");
  res.status(201).location(`${req.baseUrl}/${user._id}`).json(userView(user));
});

router.get("/:userId", requirePermission("users:read"), loadUser, (req, res) =>
  res.json(userView(req.target))
);

router.patch("/:userId", requirePermission("users:update"), loadUser, async (req, res) => {
  const body = req.body || {};
  const ALLOWED = ["fullName", "phone", "email", "status"];
  const details = notAllowedFields(body, ALLOWED);
  if (body.status !== undefined && !["active", "locked"].includes(body.status))
    details.push(detail("status", "INVALID_VALUE", "status chỉ nhận active hoặc locked."));
  if (details.length)
    return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);

  if (body.status === "locked" && isSelf(req))
    return fail(res, 403, "SELF_ACTION_FORBIDDEN", "Bạn không thể tự khóa tài khoản của mình.");

  if (body.status === "locked" && req.target.status === "active" && (await isLastSuperAdmin(req.target)))
    return fail(
      res,
      409,
      "LAST_SUPER_ADMIN",
      "Không thể khóa super-admin đang hoạt động cuối cùng của hệ thống."
    );

  if (body.email !== undefined) {
    const email = String(body.email).trim().toLowerCase();
    if (email !== req.target.email && (await User.exists({ email, _id: { $ne: req.target._id } })))
      return fail(res, 409, "EMAIL_ALREADY_EXISTS", "Email đã được sử dụng.");
  }

  for (const k of ALLOWED) if (k in body) req.target[k] = body[k];
  await req.target.save();

  res.json(userView(req.target));
});

router.delete(
  "/:userId",
  requirePermission("users:delete"),
  loadUser,
  async (req, res) => {
    if (isSelf(req))
      return fail(res, 403, "SELF_ACTION_FORBIDDEN", "Bạn không thể tự xóa tài khoản của mình.");

    if (req.target.status === "active" && (await isLastSuperAdmin(req.target)))
      return fail(
        res,
        409,
        "LAST_SUPER_ADMIN",
        "Không thể xóa super-admin đang hoạt động cuối cùng của hệ thống."
      );
    
      req.target.status = "deleted";
      await req.target.save();
      res.status(204).end();

  }
);

router.get(
  "/:userId/roles",
  requirePermission("users:read"),
  loadUser,
  (req, res) => {
    const roles = req.target.roles.map(roleSummary);
    res.json({ data: roles, meta: { totalItems: roles.length } });
  }
);

router.put(
  "/:userId/roles/:roleId",
  requirePermission("roles:assign"),
  loadUser,
  loadRole,
  async (req, res) => {
    const missing = missingPermissions(req.role.permissions, req.permissions);
    if (missing.length)
      return fail(res, 403, "PRIVILEGE_ESCALATION", `Không thể gán role '${req.role.code}' vì bạn không có quyền: ${missing.join(", ")}.`);
    await User.updateOne({_id: req.target._id}, {$addToSet: {roles: req.role._id}});
    res.status(204).end();
  }
);

router.delete(
  "/:userId/roles/:roleId",
  requirePermission("roles:assign"),
  loadUser,
  loadRole,
  async (req, res) => {
    if(isSelf(req))
      return fail(res, 403, "SELF_ACTION_FORBIDDEN", "Không thể tự gỡ vai trò của mình.");

    const missing = missingPermissions(req.role.permissions, req.permissions);
    if (missing.length)
      return fail(res, 403, "PRIVILEGE_ESCALATION", `Không thể gỡ role '${req.role.code}' vì bạn không có quyền: ${missing.join(", ")}.`);

    if(req.role.code === "super-admin" && req.target.status === "active" && (await isLastSuperAdmin(req.target)))
      return fail(res, 409, "LAST_SUPER_ADMIN", "Không thể gỡ vai trò của super-admin cuối cùng đang hoạt động trong hệ thống.");
    await User.updateOne({_id: req.target._id}, {$pull: {roles: req.role._id}});
    res.status(204).end();
  }
);

module.exports = router;
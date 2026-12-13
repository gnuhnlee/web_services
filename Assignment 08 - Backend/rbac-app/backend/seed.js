require("dotenv").config();

const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const Permission = require("./models/Permission");
const Role = require("./models/Role");
const User = require("./models/User");

const PERMISSIONS = [
  ["users:read", "Xem danh sách và chi tiết người dùng"],
  ["users:create", "Tạo người dùng"],
  ["users:update", "Sửa thông tin, khóa/mở khóa người dùng"],
  ["users:delete", "Xóa người dùng"],
  ["roles:read", "Xem role và quyền của role"],
  ["roles:create", "Tạo role"],
  ["roles:update", "Sửa role, thay bộ quyền của role"],
  ["roles:delete", "Xóa role"],
  ["roles:assign", "Gán / gỡ role cho người dùng"],
  ["permissions:read", "Xem danh mục quyền"],
].map(([code, description]) => ({
  code,
  resource: code.split(":")[0],
  action: code.split(":")[1],
  description,
}));

const ROLES = [
  {
    code: "super-admin",
    name: "Quản trị viên tối cao",
    isSystem: true,
    permissions: PERMISSIONS.map((p) => p.code),
  },
  {
    code: "user-manager",
    name: "Quản lý người dùng",
    description: "Quản lý người dùng và gán vai trò",
    isSystem: true,
    permissions: [
      "users:read",
      "users:create",
      "users:update",
      "roles:read",
      "roles:assign",
      "permissions:read",
    ],
  },
  {
    code: "auditor",
    name: "Kiểm toán viên",
    description: "Chỉ xem, không sửa dữ liệu",
    isSystem: true,
    permissions: ["users:read", "roles:read", "permissions:read"],
  },
  {
    code: "member",
    name: "Thành viên",
    description: "Không có quyền quản trị",
    isSystem: true,
    permissions: [],
  },
  {
    code: "viewer",
    name: "Người xem",
    description: "Không có quyền quản trị",
    isSystem: false,
    permissions: ["users:read"],
  },
];

const USERS = [
  {
    email: "20235393@sis.hust.edu.vn",
    fullName: "Lê Hồng Nhung",
    phone: "+84365529310",
    password: "Admin@2026",
    roles: ["super-admin"],
  },
  { email: "anv@gmail.com", fullName: "Nguyễn Văn A", password: "ANV@2026", roles: ["user-manager"] },
  { email: "bnv@gmail.com", fullName: "Nguyễn Văn B", password: "BNV@2026", roles: ["auditor"] },
  { email: "cnv@gmail.com", fullName: "Nguyễn Văn C", password: "CNV@2026", roles: ["member"] },
  { email: "dnv@gmail.com", fullName: "Nguyễn Văn D", password: "DNV@2026", roles: ["member"] },
  { email: "env@gmail.com", fullName: "Nguyễn Văn E", password: "ENV@2026", roles: ["member"] },
  { email: "fnv@gmail.com", fullName: "Nguyễn Văn F", password: "FNV@2026", roles: ["viewer"] },
];

(async () => {
  await mongoose.connect(process.env.MONGODB_URI);

  await Promise.all([
    Permission.deleteMany({}),
    Role.deleteMany({}),
    User.deleteMany({}),
  ]);

  await Promise.all([Permission.init(), Role.init(), User.init()]); 

  await Permission.insertMany(PERMISSIONS);

  const roles = await Role.insertMany(ROLES);
  const roleId = Object.fromEntries(roles.map((r) => [r.code, r._id]));

  for (const u of USERS) {
    await User.create({
      email: u.email,
      fullName: u.fullName,
      phone: u.phone ?? null,
      passwordHash: await bcrypt.hash(u.password, 10),
      roles: u.roles.map((code) => roleId[code]),
    });
  }

  console.log(
    `Đã tạo ${PERMISSIONS.length} quyền, ${roles.length} role, ${USERS.length} người dùng.`
  );

  await mongoose.disconnect();
})();
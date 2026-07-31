require('dotenv').config();

const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const { DatabaseSync } = require('node:sqlite');
const { Server } = require('socket.io');

const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const DATA_DIR = path.resolve(process.env.DATA_DIR || __dirname);
const DB_PATH = path.join(DATA_DIR, 'foundation.db');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const GAME_API_KEY = String(process.env.GAME_API_KEY || '');
const ALLOW_REGISTRATION = String(process.env.ALLOW_REGISTRATION || 'true').toLowerCase() === 'true';
const REGISTRATION_CODE = String(process.env.REGISTRATION_CODE || '');
const SERVER_SCOPES = Object.freeze({
  ONLY_EVENTS: 'OnlyEvents',
  CLASSIC: 'Classic'
});
const SERVER_SCOPE_VALUES = Object.freeze(Object.values(SERVER_SCOPES));
const SERVER_SCOPE_LABELS = Object.freeze({
  [SERVER_SCOPES.ONLY_EVENTS]: 'OnlyEvents',
  [SERVER_SCOPES.CLASSIC]: 'Classic'
});
const DEFAULT_POSITION_DEFINITIONS = [
  { name: 'Стажёр', minimumPoints: 0.5 },
  { name: 'Мл. Ивент Мейкер', minimumPoints: 1 },
  { name: 'Ивент Мейкер', minimumPoints: 1.5 },
  { name: 'Ст. Ивент Мейкер', minimumPoints: 2 },
  { name: 'Мл. Ивент Мастер', minimumPoints: 2.5 },
  { name: 'Ивент Мастер', minimumPoints: 3 },
  { name: 'Ст. Ивент Мастер', minimumPoints: 3.5 },
  { name: 'Помощник Куратора', minimumPoints: 4 },
  { name: 'Куратор', minimumPoints: 4.5 },
  { name: 'Глава', minimumPoints: 5 },
  { name: 'Совет О5', minimumPoints: 5 }
];
const LEGACY_POSITION_ALIASES = Object.freeze({
  'стажер': 'Стажёр',
  'администратор': 'Мл. Ивент Мейкер',
  'старший администратор': 'Ивент Мейкер',
  'ст администратор': 'Ивент Мейкер',
  'куратор': 'Куратор',
  'глава': 'Глава'
});
const PROMOTION_POSITIONS = DEFAULT_POSITION_DEFINITIONS.filter(item => item.name !== 'Совет О5').map(item => item.name);
const LEGACY_PROMOTION_NEXT = new Map([
  ['стажер ое', 'Мл. Ивент Мейкер'],
  ['стажер oe', 'Мл. Ивент Мейкер'],
  ['администратор ое', 'Ивент Мейкер'],
  ['администратор oe', 'Ивент Мейкер'],
  ['старший администратор ое', 'Ст. Ивент Мейкер'],
  ['старший администратор oe', 'Ст. Ивент Мейкер'],
  ['куратор ое', 'Глава'],
  ['куратор oe', 'Глава'],
  ['глава ое', null],
  ['глава oe', null]
]);
const ROLEPLAY_POINTS = Object.freeze({ NRP: 1, LRP: 2, MRP: 3, HRP: 4, FRP: 5 });
const SHOP_ITEMS = Object.freeze([
  { id: 'nu-7', name: 'Ню-7 || «Удар Молота»', price: 3000, durationMonths: 1, image: '/assets/shop/nu-7.png' },
  { id: 'eps-11', name: 'Эпсилон-11 || «Девятихвостая Лиса»', price: 4000, durationMonths: 1, image: '/assets/shop/epsilon-11.png' },
  { id: 'alfa-1', name: 'Альфа-1 || «Багряная десница»', price: 5000, durationMonths: 1, image: '/assets/shop/alpha-1.png' },
  { id: 'omega-1', name: 'OMEGA 1', price: 6000, durationMonths: 1, image: null },
  { id: 'rainbow-prefix', name: 'Радужный префикс', price: 1500, durationMonths: 1, image: '/assets/shop/rainbow-prefix.png' },
  { id: 'custom-discord-role', name: 'Кастомная роль в Discord', price: 1500, durationMonths: 1, image: '/assets/shop/custom-discord-role.jpg' },
  { id: 'gok', name: 'Боец ГОК', price: 3000, durationMonths: 1, image: '/assets/shop/goc-fighter.png' },
  { id: 'ns', name: 'Научный Сотрудник', price: 4000, durationMonths: 1, image: '/assets/shop/scientist.png' },
  { id: 'chaos', name: 'Повстанец Хаоса', price: 5000, durationMonths: 1, image: '/assets/shop/chaos-insurgent.png' }
]);
const PROMOTION_REJECTION_COOLDOWN_MS = 24 * 60 * 60 * 1000;

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: false },
  maxHttpBufferSize: 2 * 1024 * 1024
});
const db = new DatabaseSync(DB_PATH);

app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      fontSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'blob:', 'https://cdn.discordapp.com', 'https://avatars.steamstatic.com', 'https://avatars.cloudflare.steamstatic.com'],
      connectSrc: ["'self'", 'ws:', 'wss:'],
      formAction: ["'self'", 'https://steamcommunity.com'],
      frameAncestors: ["'none'"]
    }
  }
}));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '1d' }));
app.use((req, res, next) => {
  if (req.path === '/' || req.path.endsWith('.html') || req.path.endsWith('.js') || req.path.endsWith('.css')) {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  }
  next();
});
app.use(express.static(path.join(__dirname, 'public')));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много попыток. Повторите позже.' }
});

const gameLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много запросов от игрового сервера.' }
});

async function run(sql, params = []) {
  const statement = db.prepare(sql);
  const result = statement.run(...params);
  return {
    id: result.lastInsertRowid === undefined ? 0 : Number(result.lastInsertRowid),
    changes: Number(result.changes || 0)
  };
}

async function get(sql, params = []) {
  return db.prepare(sql).get(...params);
}

async function all(sql, params = []) {
  return db.prepare(sql).all(...params);
}

async function tableColumns(table) {
  return all(`PRAGMA table_info(${table})`);
}

async function ensureColumn(table, name, definition) {
  const columns = await tableColumns(table);
  if (!columns.some(column => column.name === name)) {
    await run(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
  }
}

function isDeactivatedStatus(status) {
  return String(status || '').trim().toLowerCase() === 'деактивирован';
}

function normalizedPersonnelStatus(approved, requestedStatus) {
  if (!approved) return 'Ожидает подтверждения';
  return isDeactivatedStatus(requestedStatus) ? 'Деактивирован' : 'Активен';
}

function usersTableSql(tableName = 'users') {
  return `CREATE TABLE ${tableName} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    login TEXT UNIQUE NOT NULL COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    nickname TEXT NOT NULL,
    avatar TEXT DEFAULT '',
    role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('admin','curator','member')),
    access_level INTEGER NOT NULL DEFAULT 1 CHECK(access_level BETWEEN 0 AND 6),
    strict_reprimands INTEGER NOT NULL DEFAULT 0 CHECK(strict_reprimands BETWEEN 0 AND 3),
    verbal_warnings INTEGER NOT NULL DEFAULT 0 CHECK(verbal_warnings BETWEEN 0 AND 3),
    position TEXT DEFAULT '',
    position_id INTEGER,
    department TEXT NOT NULL DEFAULT 'Only Events',
    server_scope TEXT NOT NULL DEFAULT 'OnlyEvents',
    status TEXT DEFAULT 'Активен',
    approved INTEGER NOT NULL DEFAULT 1,
    discord_id TEXT DEFAULT '',
    discord_username TEXT DEFAULT '',
    discord_avatar TEXT DEFAULT '',
    steam_id TEXT DEFAULT '',
    steam_username TEXT DEFAULT '',
    steam_avatar TEXT DEFAULT '',
    event_points REAL NOT NULL DEFAULT 0,
    admin_points REAL NOT NULL DEFAULT 0 CHECK(admin_points >= 0),
    last_event_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;
}

async function migrateUsersV24() {
  const schema = await get("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'");
  if (!schema?.sql) return;
  const needsMigration = !/role[\s\S]*member[\s\S]*curator/i.test(schema.sql)
    || /owner|supervisor|employee/i.test(schema.sql)
    || /BETWEEN\s+0\s+AND\s+5/i.test(schema.sql);
  if (!needsMigration) return;

  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    db.exec('DROP TABLE IF EXISTS users_v24');
    db.exec(usersTableSql('users_v24'));
    db.exec(`INSERT INTO users_v24 (
      id, login, password_hash, nickname, avatar, role, access_level,
      strict_reprimands, verbal_warnings, position, position_id, department, server_scope, status, approved,
      discord_id, discord_username, discord_avatar,
      steam_id, steam_username, steam_avatar, event_points, admin_points,
      last_event_at, created_at, updated_at
    ) SELECT
      id, login, password_hash, nickname, avatar,
      CASE role WHEN 'owner' THEN 'admin' WHEN 'admin' THEN 'admin'
        WHEN 'curator' THEN 'curator' WHEN 'curator' THEN 'curator' ELSE 'member' END,
      CASE WHEN role IN ('owner','admin') THEN 6 ELSE MIN(MAX(access_level,0),6) END,
      strict_reprimands, verbal_warnings, position, position_id, department,
      CASE WHEN LOWER(REPLACE(department, ' ', ''))='classic' THEN 'Classic' ELSE 'OnlyEvents' END, status, approved,
      discord_id, discord_username, discord_avatar,
      steam_id, steam_username, steam_avatar, event_points, COALESCE(admin_points, event_points, 0),
      last_event_at, created_at, COALESCE(updated_at, CURRENT_TIMESTAMP)
    FROM users`);
    db.exec('DROP TABLE users');
    db.exec('ALTER TABLE users_v24 RENAME TO users');
    db.exec('COMMIT');
    console.log('База обновлена до 2.4: роли Участник/Куратор/Администратор и баллы повышения.');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
}

function signToken(user) {
  return jwt.sign(
    { id: user.id, role: user.role, accessLevel: user.access_level },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

function normalizeSteamId(value) {
  return String(value || '').trim().replace(/@steam$/i, '');
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function roundToHalf(value) {
  return Math.round((Number(value) || 0) * 2) / 2;
}

function isHalfStep(value) {
  const number = Number(value);
  return Number.isFinite(number) && Math.abs(number * 2 - Math.round(number * 2)) < 1e-9;
}

function stripPositionOeSuffix(value) {
  return String(value || '').replace(/[\s._-]+(?:OE|ОЕ)$/iu, '').trim();
}

function positionKey(value) {
  return stripPositionOeSuffix(value)
    .toLocaleLowerCase('ru-RU')
    .replace(/ё/g, 'е')
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hadPositionOeSuffix(value) {
  return /[\s._-]+(?:OE|ОЕ)$/iu.test(String(value || '').trim());
}

function canonicalPositionName(value) {
  const raw = String(value || '').trim();
  const key = positionKey(raw);
  const canonical = DEFAULT_POSITION_DEFINITIONS.find(item => positionKey(item.name) === key);
  if (canonical) return canonical.name;
  if (hadPositionOeSuffix(raw) && LEGACY_POSITION_ALIASES[key]) return LEGACY_POSITION_ALIASES[key];
  return stripPositionOeSuffix(raw);
}

function normalizeServerScope(value, fallback = SERVER_SCOPES.ONLY_EVENTS) {
  const normalized = String(value || '').trim().toLocaleLowerCase('ru-RU').replace(/[\s_-]+/g, '');
  if (['classic', 'классик'].includes(normalized) || normalized.includes('classic')) return SERVER_SCOPES.CLASSIC;
  if (['onlyevents', 'onlyevent', 'oe', 'онлиивентс', 'онлиивент'].includes(normalized) || normalized.includes('onlyevent')) return SERVER_SCOPES.ONLY_EVENTS;
  // Legacy "Universal" records are migrated to OnlyEvents because the universal scope no longer exists.
  if (['universal', 'универсально', 'универсальный', 'both', 'оба', 'обасервера'].includes(normalized) || normalized.includes('universal')) return SERVER_SCOPES.ONLY_EVENTS;
  return SERVER_SCOPE_VALUES.includes(value) ? value : fallback;
}

function serverScopeLabel(value) {
  const scope = normalizeServerScope(value);
  return SERVER_SCOPE_LABELS[scope] || SERVER_SCOPE_LABELS[SERVER_SCOPES.ONLY_EVENTS];
}

function serverScopeContains(managerScope, targetScope) {
  return normalizeServerScope(managerScope) === normalizeServerScope(targetScope);
}

function curatorCanManageTarget(curator, target) {
  return Boolean(curator && target)
    && curator.role === 'curator'
    && target.role === 'member'
    && Number(target.access_level) < Number(curator.access_level)
    && serverScopeContains(curator.server_scope, target.server_scope);
}

function roundToHundredth(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function calculateDurationPoints(durationSeconds) {
  const seconds = Math.max(0, Number(durationSeconds) || 0);
  if (seconds < 60) return 0;
  if (seconds < 10 * 60) return 1;
  if (seconds <= 20 * 60) return 2;
  if (seconds <= 30 * 60) return 3;
  return 4;
}

function calculateEventScore({ durationSeconds, participantCount, roleplayPoints, positionPoints, preparationSeconds, helperCount }) {
  const durationMinutes = Math.max(0, Number(durationSeconds) || 0) / 60;
  const durationPoints = calculateDurationPoints(durationSeconds);
  const preparationMinutes = Math.max(0, Number(preparationSeconds) || 0) / 60;
  const participants = Math.max(1, Math.min(200, Math.floor(Number(participantCount) || 1)));
  const helpers = Math.max(0, Math.min(50, Math.floor(Number(helperCount) || 0)));
  const preparationDivisor = Math.max(1, preparationMinutes);
  const helperDivisor = Math.max(1, helpers);
  const corePoints = durationPoints * participants * (Number(roleplayPoints || 0) + Number(positionPoints || 0));
  const totalPoints = roundToHalf(corePoints / preparationDivisor / helperDivisor);
  return {
    durationMinutes: roundToHundredth(durationMinutes),
    durationPoints,
    preparationMinutes: roundToHundredth(preparationMinutes),
    preparationDivisor: roundToHundredth(preparationDivisor),
    participantCount: participants,
    helperCount: helpers,
    helperDivisor,
    corePoints: roundToHalf(corePoints),
    totalPoints
  };
}

function normalizeRoleplayLevel(value) {
  const level = String(value || 'NRP').trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(ROLEPLAY_POINTS, level) ? level : null;
}

function nextPromotionPosition(position) {
  const canonical = canonicalPositionName(position || '');
  const normalized = positionKey(canonical);
  const currentIndex = PROMOTION_POSITIONS.findIndex(item => positionKey(item) === normalized);
  if (currentIndex >= 0) return PROMOTION_POSITIONS[currentIndex + 1] || null;
  const raw = String(position || '').trim().toLocaleLowerCase('ru-RU').replace(/ё/g, 'е');
  return LEGACY_PROMOTION_NEXT.get(raw) || null;
}

function parseDatabaseDate(value) {
  if (!value) return null;
  const normalized = String(value).includes('T') ? String(value) : `${String(value).replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function promotionCooldownUntil(userId) {
  const rejected = await get(`SELECT reviewed_at, created_at FROM promotion_requests
    WHERE user_id=? AND status='rejected' ORDER BY COALESCE(reviewed_at, created_at) DESC LIMIT 1`, [userId]);
  const rejectedAt = parseDatabaseDate(rejected?.reviewed_at || rejected?.created_at);
  if (!rejectedAt) return null;
  const until = new Date(rejectedAt.getTime() + PROMOTION_REJECTION_COOLDOWN_MS);
  return until.getTime() > Date.now() ? until.toISOString() : null;
}

async function positionMinimumPoints(user) {
  if (!user) return 0;
  if (user.position_id) {
    const linkedPosition = await get('SELECT base_event_points FROM positions WHERE id=?', [user.position_id]);
    if (linkedPosition) return roundToHalf(linkedPosition.base_event_points);
  }
  const canonicalName = canonicalPositionName(user.position || '');
  const normalizedName = positionKey(canonicalName);
  if (normalizedName) {
    const positions = await all('SELECT name, base_event_points FROM positions');
    const matchedPosition = positions.find(position => positionKey(position.name) === normalizedName);
    if (matchedPosition) return roundToHalf(matchedPosition.base_event_points);
  }
  const defaultDefinition = DEFAULT_POSITION_DEFINITIONS.find(item => positionKey(item.name) === normalizedName);
  return roundToHalf(defaultDefinition?.minimumPoints || 0);
}

function promotionInfo(user, pendingRequest = null, cooldownUntil = null) {
  const points = Number(user.admin_points || 0);
  const nextPosition = nextPromotionPosition(user.position);
  const cooldownActive = Boolean(cooldownUntil && new Date(cooldownUntil).getTime() > Date.now());
  if (!nextPosition) {
    return { points, current: user.position || '', nextPosition: null, required: 0, remaining: 0, eligible: false, complete: true, pending: pendingRequest, cooldownUntil: null, cooldownActive: false };
  }
  return {
    points,
    current: user.position || '',
    nextPosition,
    required: 0,
    remaining: 0,
    eligible: Boolean(user.approved) && !pendingRequest && !cooldownActive,
    complete: false,
    pending: pendingRequest,
    cooldownUntil,
    cooldownActive
  };
}

function serializeUser(row, viewer = null) {
  const ownProfile = viewer && Number(viewer.id) === Number(row.id);
  const manager = viewer && ['admin', 'curator'].includes(viewer.role);
  return {
    id: row.id,
    login: ownProfile || manager ? row.login : undefined,
    nickname: row.nickname,
    avatar: row.avatar || '',
    role: row.role,
    accessLevel: row.access_level,
    strictReprimands: row.strict_reprimands,
    verbalWarnings: row.verbal_warnings,
    position: row.position || '',
    positionId: row.position_id ? Number(row.position_id) : null,
    department: serverScopeLabel(row.server_scope || row.department),
    serverScope: normalizeServerScope(row.server_scope || row.department),
    serverLabel: serverScopeLabel(row.server_scope || row.department),
    status: row.status || 'Активен',
    approved: Boolean(row.approved),
    discordLinked: Boolean(row.discord_id),
    discordId: ownProfile || manager ? (row.discord_id || '') : undefined,
    discordUsername: row.discord_username || '',
    discordAvatar: row.discord_avatar || '',
    steamLinked: Boolean(row.steam_id),
    steamId: ownProfile || manager ? (row.steam_id || '') : undefined,
    steamUsername: row.steam_username || '',
    steamAvatar: row.steam_avatar || '',
    eventPoints: Number(row.admin_points || 0),
    adminPoints: Number(row.admin_points || 0),
    eventCount: Number(row.event_count || 0),
    totalEventSeconds: Number(row.total_event_seconds || 0),
    lastEventAt: row.last_event_at || null,
    createdAt: row.created_at
  };
}

async function userById(id) {
  return get(`
    SELECT u.*,
      (SELECT COUNT(*) FROM events e WHERE e.host_user_id=u.id AND e.status='completed') AS event_count,
      (SELECT COALESCE(SUM(e.duration_seconds),0) FROM events e WHERE e.host_user_id=u.id AND e.status='completed') AS total_event_seconds
    FROM users u WHERE u.id=?
  `, [id]);
}

async function userBySteamId(steamId) {
  return get(`
    SELECT u.*,
      (SELECT COUNT(*) FROM events e WHERE e.host_user_id=u.id AND e.status='completed') AS event_count,
      (SELECT COALESCE(SUM(e.duration_seconds),0) FROM events e WHERE e.host_user_id=u.id AND e.status='completed') AS total_event_seconds
    FROM users u WHERE u.steam_id=?
  `, [normalizeSteamId(steamId)]);
}

async function userByDiscordId(discordId) {
  return get(`
    SELECT u.*,
      (SELECT COUNT(*) FROM events e WHERE e.host_user_id=u.id AND e.status='completed') AS event_count,
      (SELECT COALESCE(SUM(e.duration_seconds),0) FROM events e WHERE e.host_user_id=u.id AND e.status='completed') AS total_event_seconds
    FROM users u WHERE u.discord_id=?
  `, [String(discordId)]);
}

async function auth(req, res, next) {
  try {
    const token = req.cookies.session;
    if (!token) return res.status(401).json({ error: 'Требуется авторизация.' });
    const payload = jwt.verify(token, JWT_SECRET);
    const user = await userById(payload.id);
    if (!user) return res.status(401).json({ error: 'Пользователь не найден.' });
    if (isDeactivatedStatus(user.status)) return res.status(403).json({ error: 'Аккаунт деактивирован. Доступ к порталу закрыт.' });
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Сессия недействительна.' });
  }
}

function requireRoles(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Недостаточно прав.' });
    next();
  };
}

function requireApproved(req, res, next) {
  if (isDeactivatedStatus(req.user.status)) return res.status(403).json({ error: 'Аккаунт деактивирован.' });
  if (!req.user.approved) return res.status(403).json({ error: 'Аккаунт ещё не подтверждён руководителем.' });
  next();
}

function gameAuth(req, res, next) {
  const provided = req.get('x-api-key') || req.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!GAME_API_KEY) return res.status(503).json({ error: 'GAME_API_KEY не настроен на сайте.' });
  if (!safeEqual(provided, GAME_API_KEY)) return res.status(401).json({ error: 'Неверный ключ игрового сервера.' });
  next();
}

function clampWarning(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 3) return null;
  return n;
}

function baseUrl(req) {
  return String(process.env.APP_BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
}

async function audit(actorId, action, targetUserId = null, details = {}) {
  await run(
    'INSERT INTO audit_log (actor_id, action, target_user_id, details) VALUES (?, ?, ?, ?)',
    [actorId || null, action, targetUserId || null, JSON.stringify(details)]
  );
}

async function pushNotification(userId, type, title, message, actorId = null, metadata = {}) {
  try {
    const normalizedUserId = Number(userId);
    if (!Number.isInteger(normalizedUserId) || normalizedUserId <= 0) return null;
    const result = await run(`INSERT INTO notifications
      (user_id, type, title, message, actor_id, metadata)
      VALUES (?, ?, ?, ?, ?, ?)`, [
      normalizedUserId,
      String(type || 'system').slice(0, 60),
      String(title || 'Уведомление').slice(0, 160),
      String(message || '').slice(0, 3000),
      actorId ? Number(actorId) : null,
      JSON.stringify(metadata || {})
    ]);
    const notification = await get(`
      SELECT n.id, n.user_id, n.type, n.title, n.message, n.metadata, n.is_read, n.created_at,
        actor.nickname AS actor_name
      FROM notifications n
      LEFT JOIN users actor ON actor.id=n.actor_id
      WHERE n.id=?`, [result.id]);
    io.to(`user:${normalizedUserId}`).emit('notification', notification);
    return notification;
  } catch (error) {
    console.error('Не удалось создать уведомление:', error);
    return null;
  }
}

async function mergePositionInto(source, target) {
  if (!source || !target || Number(source.id) === Number(target.id)) return;
  await run('UPDATE users SET position_id=?, position=? WHERE position_id=?', [target.id, target.name, source.id]);
  await run('DELETE FROM positions WHERE id=?', [source.id]);
}

async function normalizePositionsCatalog() {
  let positions = await all('SELECT id, name, is_system, sort_order, base_event_points FROM positions ORDER BY id');

  for (const [index, definition] of DEFAULT_POSITION_DEFINITIONS.entries()) {
    const existing = positions.find(position => positionKey(position.name) === positionKey(definition.name) && !hadPositionOeSuffix(position.name));
    if (existing) {
      await run('UPDATE positions SET name=?, is_system=1, sort_order=?, base_event_points=? WHERE id=?',
        [definition.name, index + 1, definition.minimumPoints, existing.id]);
      existing.name = definition.name;
      existing.is_system = 1;
      existing.sort_order = index + 1;
      existing.base_event_points = definition.minimumPoints;
    } else {
      const created = await run(`INSERT INTO positions (name, is_system, sort_order, base_event_points)
        VALUES (?, 1, ?, ?)`, [definition.name, index + 1, definition.minimumPoints]);
      positions.push({ id: created.id, name: definition.name, is_system: 1, sort_order: index + 1, base_event_points: definition.minimumPoints });
    }
  }

  positions = await all('SELECT id, name, is_system, sort_order, base_event_points FROM positions ORDER BY id');
  const canonicalTargets = new Map();
  for (const definition of DEFAULT_POSITION_DEFINITIONS) {
    const target = positions.find(position => positionKey(position.name) === positionKey(definition.name) && !hadPositionOeSuffix(position.name));
    if (target) canonicalTargets.set(definition.name, target);
  }

  for (const source of [...positions]) {
    const canonicalName = canonicalPositionName(source.name);
    const definition = DEFAULT_POSITION_DEFINITIONS.find(item => positionKey(item.name) === positionKey(canonicalName));
    if (definition) {
      const target = canonicalTargets.get(definition.name);
      if (target && Number(target.id) !== Number(source.id)) await mergePositionInto(source, target);
      continue;
    }

    if (hadPositionOeSuffix(source.name)) {
      const strippedName = stripPositionOeSuffix(source.name);
      const currentRows = await all('SELECT id, name, is_system, sort_order, base_event_points FROM positions ORDER BY id');
      const duplicate = currentRows.find(position => Number(position.id) !== Number(source.id) && positionKey(position.name) === positionKey(strippedName));
      if (duplicate) await mergePositionInto(source, duplicate);
      else if (strippedName) await run('UPDATE positions SET name=? WHERE id=?', [strippedName, source.id]);
    }
  }

  positions = await all('SELECT id, name, is_system, sort_order, base_event_points FROM positions ORDER BY is_system DESC, sort_order, id');
  const seen = new Map();
  for (const source of positions) {
    const key = positionKey(source.name);
    if (!key) continue;
    const target = seen.get(key);
    if (!target) {
      seen.set(key, source);
      continue;
    }
    await mergePositionInto(source, target);
  }

  positions = await all('SELECT id, name FROM positions ORDER BY id');
  const users = await all('SELECT id, position, position_id FROM users');
  for (const user of users) {
    const linked = positions.find(position => Number(position.id) === Number(user.position_id));
    const desiredName = canonicalPositionName(linked?.name || user.position || '');
    const target = positions.find(position => positionKey(position.name) === positionKey(desiredName));
    if (target) await run('UPDATE users SET position=?, position_id=? WHERE id=?', [target.name, target.id, user.id]);
    else if (user.position_id || user.position) await run("UPDATE users SET position='', position_id=NULL WHERE id=?", [user.id]);
  }
}

async function normalizePromotionPositionNames() {
  const exists = await get("SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name='promotion_requests'");
  if (!exists) return;
  const requests = await all('SELECT id, from_position, to_position FROM promotion_requests');
  for (const request of requests) {
    const fromPosition = canonicalPositionName(request.from_position || '');
    const toPosition = canonicalPositionName(request.to_position || '');
    if (fromPosition !== String(request.from_position || '') || toPosition !== String(request.to_position || '')) {
      await run('UPDATE promotion_requests SET from_position=?, to_position=? WHERE id=?', [fromPosition, toPosition, request.id]);
    }
  }
}

async function initDb() {
  await run('PRAGMA foreign_keys = ON');
  await run('PRAGMA journal_mode = WAL');

  await run(usersTableSql('users').replace('CREATE TABLE users', 'CREATE TABLE IF NOT EXISTS users'));

  await ensureColumn('users', 'approved', 'INTEGER NOT NULL DEFAULT 1');
  await ensureColumn('users', 'discord_id', "TEXT DEFAULT ''");
  await ensureColumn('users', 'discord_username', "TEXT DEFAULT ''");
  await ensureColumn('users', 'discord_avatar', "TEXT DEFAULT ''");
  await ensureColumn('users', 'steam_id', "TEXT DEFAULT ''");
  await ensureColumn('users', 'steam_username', "TEXT DEFAULT ''");
  await ensureColumn('users', 'steam_avatar', "TEXT DEFAULT ''");
  await ensureColumn('users', 'event_points', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumn('users', 'last_event_at', 'TEXT');
  await ensureColumn('users', 'updated_at', 'TEXT');
  await ensureColumn('users', 'position_id', 'INTEGER');
  await ensureColumn('users', 'department', "TEXT NOT NULL DEFAULT 'Only Events'");
  await ensureColumn('users', 'server_scope', "TEXT NOT NULL DEFAULT 'OnlyEvents'");
  await ensureColumn('users', 'admin_points', 'REAL NOT NULL DEFAULT 0');
  await migrateUsersV24();

  await run(`CREATE TABLE IF NOT EXISTS positions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL COLLATE NOCASE,
    created_by INTEGER,
    is_system INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 100,
    base_event_points REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(created_by) REFERENCES users(id) ON DELETE SET NULL
  )`);
  await ensureColumn('positions', 'base_event_points', 'REAL NOT NULL DEFAULT 0');
  await run("UPDATE users SET position='Совет О5' WHERE position='Руководитель администрации'");
  await normalizePositionsCatalog();
  await run('CREATE INDEX IF NOT EXISTS idx_users_position ON users(position_id)');

  const usersForServerMigration = await all('SELECT id, department, server_scope FROM users');
  for (const user of usersForServerMigration) {
    const fallback = normalizeServerScope(user.department, SERVER_SCOPES.ONLY_EVENTS);
    const serverScope = normalizeServerScope(user.server_scope, fallback);
    await run('UPDATE users SET server_scope=? WHERE id=?', [serverScope, user.id]);
  }
  await run("UPDATE users SET server_scope='OnlyEvents' WHERE server_scope='Universal' OR LOWER(server_scope) LIKE '%universal%' OR LOWER(server_scope) LIKE '%универс%'");
  await run("UPDATE users SET department=CASE server_scope WHEN 'Classic' THEN 'Classic' ELSE 'Only Events' END");
  await run("UPDATE users SET status='Ожидает подтверждения' WHERE approved=0");
  await run("UPDATE users SET status='Активен' WHERE approved=1 AND status NOT IN ('Активен','Деактивирован')");
  await run("UPDATE users SET role='admin', access_level=6 WHERE role='admin'");
  await run("UPDATE users SET role='member', access_level=4 WHERE UPPER(login)='TWILIGHT' OR UPPER(nickname)='TWILIGHT'");
  await run('UPDATE users SET admin_points=MAX(COALESCE(admin_points,0), COALESCE(event_points,0))');
  await run('UPDATE users SET event_points=admin_points');
  await run('DROP INDEX IF EXISTS idx_users_single_owner');

  await run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_discord_unique
    ON users(discord_id) WHERE discord_id IS NOT NULL AND discord_id <> ''`);
  await run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_steam_unique
    ON users(steam_id) WHERE steam_id IS NOT NULL AND steam_id <> ''`);

  await run(`CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_uid TEXT UNIQUE NOT NULL,
    server_id TEXT NOT NULL,
    server_scope TEXT NOT NULL DEFAULT 'OnlyEvents',
    name TEXT NOT NULL,
    host_user_id INTEGER,
    host_steam_id TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    duration_minutes REAL NOT NULL DEFAULT 0,
    participant_count INTEGER NOT NULL DEFAULT 1,
    preparation_seconds INTEGER NOT NULL DEFAULT 0,
    preparation_minutes REAL NOT NULL DEFAULT 0,
    helper_count INTEGER NOT NULL DEFAULT 0,
    core_points REAL NOT NULL DEFAULT 0,
    preparation_points REAL NOT NULL DEFAULT 0,
    helper_points REAL NOT NULL DEFAULT 0,
    formula_version TEXT NOT NULL DEFAULT 'legacy',
    points_awarded REAL NOT NULL DEFAULT 0,
    position_points REAL NOT NULL DEFAULT 0,
    duration_points REAL NOT NULL DEFAULT 0,
    roleplay_points REAL NOT NULL DEFAULT 0,
    roleplay_level TEXT NOT NULL DEFAULT 'NRP',
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','completed','cancelled','forced')),
    cancellation_reason TEXT DEFAULT '',
    discord_message_id TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(host_user_id) REFERENCES users(id) ON DELETE SET NULL
  )`);
  await ensureColumn('events', 'server_scope', "TEXT NOT NULL DEFAULT 'OnlyEvents'");
  await ensureColumn('events', 'duration_minutes', 'REAL NOT NULL DEFAULT 0');
  await ensureColumn('events', 'participant_count', 'INTEGER NOT NULL DEFAULT 1');
  await ensureColumn('events', 'preparation_seconds', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumn('events', 'preparation_minutes', 'REAL NOT NULL DEFAULT 0');
  await ensureColumn('events', 'helper_count', 'INTEGER NOT NULL DEFAULT 0');
  await ensureColumn('events', 'core_points', 'REAL NOT NULL DEFAULT 0');
  await ensureColumn('events', 'preparation_points', 'REAL NOT NULL DEFAULT 0');
  await ensureColumn('events', 'helper_points', 'REAL NOT NULL DEFAULT 0');
  await ensureColumn('events', 'formula_version', "TEXT NOT NULL DEFAULT 'legacy'");
  await ensureColumn('events', 'position_points', 'REAL NOT NULL DEFAULT 0');
  await ensureColumn('events', 'duration_points', 'REAL NOT NULL DEFAULT 0');
  await ensureColumn('events', 'roleplay_points', 'REAL NOT NULL DEFAULT 0');
  await ensureColumn('events', 'roleplay_level', "TEXT NOT NULL DEFAULT 'NRP'");
  await run("UPDATE events SET server_scope='OnlyEvents' WHERE server_scope='Universal' OR LOWER(server_scope) LIKE '%universal%' OR LOWER(server_scope) LIKE '%универс%'");
  await run('CREATE INDEX IF NOT EXISTS idx_events_host ON events(host_user_id, id DESC)');
  await run('CREATE INDEX IF NOT EXISTS idx_events_server_status ON events(server_id, status)');

  await run(`CREATE TABLE IF NOT EXISTS point_transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    event_id INTEGER,
    amount REAL NOT NULL,
    reason TEXT NOT NULL,
    actor_id INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(event_id) REFERENCES events(id) ON DELETE SET NULL,
    FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE SET NULL
  )`);

  await run(`CREATE TABLE IF NOT EXISTS admin_point_transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    amount REAL NOT NULL,
    balance_after REAL NOT NULL,
    reason TEXT NOT NULL,
    actor_id INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE SET NULL
  )`);
  await run('CREATE INDEX IF NOT EXISTS idx_admin_points_user ON admin_point_transactions(user_id, id DESC)');

  await run(`CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    type TEXT NOT NULL DEFAULT 'system',
    title TEXT NOT NULL,
    message TEXT NOT NULL DEFAULT '',
    actor_id INTEGER,
    metadata TEXT NOT NULL DEFAULT '{}',
    is_read INTEGER NOT NULL DEFAULT 0 CHECK(is_read IN (0,1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE SET NULL
  )`);
  await run('CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, id DESC)');

  await run(`CREATE TABLE IF NOT EXISTS promotion_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    from_position TEXT DEFAULT '',
    to_position TEXT NOT NULL,
    required_points REAL NOT NULL,
    points_snapshot REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')),
    comment TEXT DEFAULT '',
    reviewer_id INTEGER,
    reviewed_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(reviewer_id) REFERENCES users(id) ON DELETE SET NULL
  )`);
  await ensureColumn('promotion_requests', 'justification', "TEXT DEFAULT ''");
  await run('CREATE INDEX IF NOT EXISTS idx_promotion_status ON promotion_requests(status, id DESC)');
  await run("CREATE UNIQUE INDEX IF NOT EXISTS idx_promotion_one_pending ON promotion_requests(user_id) WHERE status='pending'");
  await normalizePromotionPositionNames();

  await run(`CREATE TABLE IF NOT EXISTS shop_purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    item_id TEXT NOT NULL,
    item_name TEXT NOT NULL,
    price REAL NOT NULL,
    duration_months INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','issued')),
    note TEXT DEFAULT '',
    issued_by INTEGER,
    issued_at TEXT,
    expires_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(issued_by) REFERENCES users(id) ON DELETE SET NULL
  )`);
  await run('CREATE INDEX IF NOT EXISTS idx_shop_purchases_user ON shop_purchases(user_id, id DESC)');
  await run('CREATE INDEX IF NOT EXISTS idx_shop_purchases_status ON shop_purchases(status, id DESC)');

  await run(`CREATE TABLE IF NOT EXISTS disciplinary_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('verbal','strict')),
    reason TEXT NOT NULL,
    comment TEXT DEFAULT '',
    issued_by INTEGER,
    issued_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    removed_at TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','removed')),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(issued_by) REFERENCES users(id) ON DELETE SET NULL
  )`);

  await run(`CREATE TABLE IF NOT EXISTS conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL CHECK(type IN ('direct','group')),
    title TEXT DEFAULT '',
    created_by INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(created_by) REFERENCES users(id) ON DELETE CASCADE
  )`);

  await run(`CREATE TABLE IF NOT EXISTS conversation_members (
    conversation_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(conversation_id, user_id),
    FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  )`);

  await run(`CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER NOT NULL,
    sender_id INTEGER NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
    FOREIGN KEY(sender_id) REFERENCES users(id) ON DELETE CASCADE
  )`);

  await run(`CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_id INTEGER,
    action TEXT NOT NULL,
    target_user_id INTEGER,
    details TEXT DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY(target_user_id) REFERENCES users(id) ON DELETE SET NULL
  )`);

  const existing = await get('SELECT id FROM users LIMIT 1');
  if (!existing) {
    const login = process.env.ADMIN_LOGIN || 'administrator';
    const password = process.env.ADMIN_PASSWORD || 'ChangeMe_123!';
    const hash = await bcrypt.hash(password, 12);
    const ownerPosition = await get("SELECT id, name FROM positions WHERE name='Совет О5'");
    await run(`INSERT INTO users
      (login, password_hash, nickname, role, access_level, position, position_id, approved, status)
      VALUES (?, ?, ?, 'admin', 6, ?, ?, 1, 'Активен')`,
      [login, hash, 'Администратор', ownerPosition?.name || 'Совет О5', ownerPosition?.id || null]);
    console.log(`Создан администратор: ${login}`);
  }
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (!allowed.includes(file.mimetype)) return cb(new Error('Допустимы JPG, PNG, WEBP или GIF.'));
    cb(null, true);
  }
});

app.get('/api/config', (_req, res) => {
  res.json({
    allowRegistration: ALLOW_REGISTRATION,
    registrationCodeRequired: Boolean(REGISTRATION_CODE),
    discordOAuthEnabled: Boolean(process.env.DISCORD_CLIENT_ID && process.env.DISCORD_CLIENT_SECRET),
    steamOAuthEnabled: true,
    discordBotEnabled: Boolean(process.env.DISCORD_BOT_TOKEN),
    scoringFormula: 'timePoints * participants * (roleplay + position) / max(1, preparationMinutes) / max(1, helpers)',
    roleplayRules: ROLEPLAY_POINTS,
    positionMinimums: DEFAULT_POSITION_DEFINITIONS.map(item => ({ position: item.name, points: item.minimumPoints })),
    serverScopes: SERVER_SCOPE_VALUES.map(value => ({ value, label: serverScopeLabel(value) })),
    shopItems: SHOP_ITEMS
  });
});

app.post('/api/auth/login', authLimiter, async (req, res) => {
  try {
    const login = String(req.body.login || '').trim();
    const password = String(req.body.password || '');
    if (!login || !password) return res.status(400).json({ error: 'Введите логин и пароль.' });

    const user = await get('SELECT * FROM users WHERE login=?', [login]);
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: 'Неверный логин или пароль.' });
    }
    if (isDeactivatedStatus(user.status)) {
      return res.status(403).json({ error: 'Аккаунт деактивирован. Вы больше не числитесь в составе администрации.' });
    }

    res.cookie('session', signToken(user), {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 7 * 24 * 60 * 60 * 1000
    });
    res.json({ user: serializeUser(await userById(user.id), user) });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Ошибка сервера.' });
  }
});

app.post('/api/auth/register', authLimiter, async (req, res) => {
  try {
    if (!ALLOW_REGISTRATION) return res.status(403).json({ error: 'Самостоятельная регистрация отключена.' });
    if (REGISTRATION_CODE && !safeEqual(req.body.registrationCode, REGISTRATION_CODE)) {
      return res.status(403).json({ error: 'Неверный код регистрации.' });
    }

    const login = String(req.body.login || '').trim();
    const password = String(req.body.password || '');
    const nickname = String(req.body.nickname || '').trim();
    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(login)) {
      return res.status(400).json({ error: 'Логин: 3–32 символа, латиница, цифры, точка, дефис или подчёркивание.' });
    }
    if (password.length < 8) return res.status(400).json({ error: 'Пароль должен содержать минимум 8 символов.' });
    if (!nickname || nickname.length > 40) return res.status(400).json({ error: 'Укажите ник до 40 символов.' });

    const hash = await bcrypt.hash(password, 12);
    const result = await run(`INSERT INTO users
      (login, password_hash, nickname, role, access_level, position, position_id, approved, status)
      VALUES (?, ?, ?, 'member', 0, '', NULL, 0, 'Ожидает подтверждения')`,
      [login, hash, nickname]);
    const user = await userById(result.id);
    res.cookie('session', signToken(user), {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 7 * 24 * 60 * 60 * 1000
    });
    await audit(result.id, 'user_registered', result.id, {});
    res.status(201).json({ user: serializeUser(user, user) });
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) return res.status(409).json({ error: 'Такой логин уже занят.' });
    console.error(error);
    res.status(500).json({ error: 'Не удалось создать аккаунт.' });
  }
});

app.post('/api/auth/logout', (_req, res) => {
  res.clearCookie('session');
  res.json({ ok: true });
});

app.get('/api/me', auth, async (req, res) => {
  res.json({ user: serializeUser(await userById(req.user.id), req.user) });
});

app.get('/api/me/dashboard', auth, async (req, res) => {
  const user = await userById(req.user.id);
  const events = await all(`
    SELECT event_uid, server_id, server_scope, name, started_at, finished_at, duration_seconds, duration_minutes, participant_count, preparation_seconds, preparation_minutes, helper_count, core_points, preparation_points, helper_points, formula_version, points_awarded, position_points, duration_points, roleplay_points, roleplay_level, status
    FROM events WHERE host_user_id=? ORDER BY id DESC LIMIT 50
  `, [req.user.id]);
  const discipline = await all(`
    SELECT d.id, d.type, d.reason, d.comment, d.issued_at, d.removed_at, d.status,
           issuer.nickname AS issuer_name
    FROM disciplinary_actions d
    LEFT JOIN users issuer ON issuer.id=d.issued_by
    WHERE d.user_id=? ORDER BY d.id DESC LIMIT 50
  `, [req.user.id]);
  const pendingPromotion = await get(`SELECT id, to_position, required_points, points_snapshot, status, created_at
    FROM promotion_requests WHERE user_id=? AND status='pending' ORDER BY id DESC LIMIT 1`, [req.user.id]);
  const cooldownUntil = await promotionCooldownUntil(req.user.id);
  res.json({ user: serializeUser(user, req.user), events, discipline, promotion: promotionInfo(user, pendingPromotion || null, cooldownUntil) });
});

app.get('/api/users', auth, async (req, res) => {
  if (!req.user.approved) {
    const self = await userById(req.user.id);
    return res.json({ users: [serializeUser(self, req.user)] });
  }
  const rows = await all(`
    SELECT u.*,
      (SELECT COUNT(*) FROM events e WHERE e.host_user_id=u.id AND e.status='completed') AS event_count,
      (SELECT COALESCE(SUM(e.duration_seconds),0) FROM events e WHERE e.host_user_id=u.id AND e.status='completed') AS total_event_seconds
    FROM users u
    ORDER BY u.approved DESC, CASE WHEN u.status='Деактивирован' THEN 1 ELSE 0 END, u.access_level DESC, u.nickname COLLATE NOCASE
  `);
  res.json({ users: rows.map(row => serializeUser(row, req.user)) });
});

app.get('/api/users/:id/profile', auth, async (req, res) => {
  if (!req.user.approved && Number(req.params.id) !== Number(req.user.id)) {
    return res.status(403).json({ error: 'Аккаунт ещё не подтверждён руководителем.' });
  }
  const target = await userById(Number(req.params.id));
  if (!target) return res.status(404).json({ error: 'Сотрудник не найден.' });
  const events = await all(`
    SELECT event_uid, server_id, server_scope, name, started_at, finished_at, duration_seconds, duration_minutes, participant_count, preparation_seconds, preparation_minutes, helper_count, core_points, preparation_points, helper_points, formula_version, points_awarded, position_points, duration_points, roleplay_points, roleplay_level, status
    FROM events WHERE host_user_id=? ORDER BY id DESC LIMIT 30
  `, [target.id]);
  const canSeeDiscipline = target.id === req.user.id || req.user.role === 'admin' || curatorCanManageTarget(req.user, target);
  const discipline = canSeeDiscipline ? await all(`
    SELECT d.id, d.type, d.reason, d.comment, d.issued_at, d.removed_at, d.status,
           issuer.nickname AS issuer_name
    FROM disciplinary_actions d
    LEFT JOIN users issuer ON issuer.id=d.issued_by
    WHERE d.user_id=? ORDER BY d.id DESC LIMIT 50
  `, [target.id]) : [];
  res.json({ user: serializeUser(target, req.user), events, discipline });
});

app.get('/api/positions', auth, async (_req, res) => {
  const positions = await all(`
    SELECT p.id, p.name, p.is_system, p.sort_order, p.base_event_points, p.created_at,
      creator.nickname AS created_by_name,
      (SELECT COUNT(*) FROM users u WHERE u.position_id=p.id) AS assigned_count
    FROM positions p
    LEFT JOIN users creator ON creator.id=p.created_by
    ORDER BY p.sort_order, p.name COLLATE NOCASE
  `);
  res.json({ positions: positions.map(position => ({
    id: Number(position.id),
    name: position.name,
    isSystem: Boolean(position.is_system),
    assignedCount: Number(position.assigned_count || 0),
    minimumPoints: Number(position.base_event_points || 0),
    createdByName: position.created_by_name || '',
    createdAt: position.created_at
  })) });
});

app.post('/api/positions', auth, requireRoles('admin'), async (req, res) => {
  try {
    const rawName = String(req.body.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const name = stripPositionOeSuffix(rawName);
    const rawMinimumPoints = Number(req.body.minimumPoints);
    if (name.length < 2) return res.status(400).json({ error: 'Название должности должно содержать минимум 2 символа.' });
    const existingNames = await all('SELECT name FROM positions');
    if (existingNames.some(position => positionKey(position.name) === positionKey(name))) {
      return res.status(409).json({ error: 'Такая должность уже существует.' });
    }
    if (!isHalfStep(rawMinimumPoints) || rawMinimumPoints < 0 || rawMinimumPoints > 100) return res.status(400).json({ error: 'Минимум должности должен быть от 0 до 100 с шагом 0,5.' });
    const minimumPoints = roundToHalf(rawMinimumPoints);
    const result = await run(`INSERT INTO positions (name, created_by, is_system, sort_order, base_event_points)
      VALUES (?, ?, 0, 100, ?)`, [name, req.user.id, minimumPoints]);
    await audit(req.user.id, 'position_created', null, { positionId: result.id, name, minimumPoints });
    const position = await get('SELECT * FROM positions WHERE id=?', [result.id]);
    res.status(201).json({ position: { id: Number(position.id), name: position.name, isSystem: false, assignedCount: 0, minimumPoints: Number(position.base_event_points || 0) } });
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) return res.status(409).json({ error: 'Такая должность уже существует.' });
    console.error(error);
    res.status(500).json({ error: 'Не удалось создать должность.' });
  }
});

app.patch('/api/positions/:id', auth, requireRoles('admin'), async (req, res) => {
  try {
    const positionId = Number(req.params.id);
    const position = await get('SELECT * FROM positions WHERE id=?', [positionId]);
    if (!position) return res.status(404).json({ error: 'Должность не найдена.' });
    const rawMinimumPoints = Number(req.body.minimumPoints);
    if (!isHalfStep(rawMinimumPoints) || rawMinimumPoints < 0 || rawMinimumPoints > 100) return res.status(400).json({ error: 'Минимум должности должен быть от 0 до 100 с шагом 0,5.' });
    const minimumPoints = roundToHalf(rawMinimumPoints);
    await run('UPDATE positions SET base_event_points=? WHERE id=?', [minimumPoints, positionId]);
    await audit(req.user.id, 'position_points_updated', null, { positionId, name: position.name, minimumPoints });
    res.json({ ok: true, minimumPoints });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Не удалось изменить минимум должности.' });
  }
});

app.delete('/api/positions/:id', auth, requireRoles('admin'), async (req, res) => {
  const positionId = Number(req.params.id);
  const position = await get('SELECT * FROM positions WHERE id=?', [positionId]);
  if (!position) return res.status(404).json({ error: 'Должность не найдена.' });
  if (position.is_system) return res.status(403).json({ error: 'Системную должность удалить нельзя.' });
  const assigned = await get('SELECT COUNT(*) AS count FROM users WHERE position_id=?', [positionId]);
  if (Number(assigned.count || 0) > 0) {
    return res.status(409).json({ error: 'Сначала назначьте сотрудникам другую должность.' });
  }
  await run('DELETE FROM positions WHERE id=?', [positionId]);
  await audit(req.user.id, 'position_deleted', null, { positionId, name: position.name });
  res.json({ ok: true });
});

app.post('/api/users', auth, requireRoles('admin'), async (req, res) => {
  try {
    const login = String(req.body.login || '').trim();
    const password = String(req.body.password || '');
    const nickname = String(req.body.nickname || '').trim();
    const requestedRole = String(req.body.role || 'member');
    const role = ['admin', 'curator', 'member'].includes(requestedRole) ? requestedRole : 'member';
    const approved = req.body.approved === false ? 0 : 1;
    let accessLevel = Math.max(0, Math.min(6, Number(req.body.accessLevel || 1)));
    if (role === 'admin') accessLevel = 6;
    const requestedPositionId = Number(req.body.positionId || 0);
    const positionRow = requestedPositionId ? await get('SELECT id, name FROM positions WHERE id=?', [requestedPositionId]) : null;
    if (requestedPositionId && !positionRow) return res.status(400).json({ error: 'Выбранная должность не существует.' });
    const positionId = positionRow ? Number(positionRow.id) : null;
    const position = positionRow?.name || '';
    const serverScope = normalizeServerScope(req.body.serverScope || req.body.department, SERVER_SCOPES.ONLY_EVENTS);
    const department = serverScopeLabel(serverScope);
    const status = normalizedPersonnelStatus(approved, req.body.status);
    const discordId = String(req.body.discordId || '').trim();
    const discordUsername = String(req.body.discordUsername || '').trim().slice(0, 80);
    const steamId = normalizeSteamId(req.body.steamId);
    const steamUsername = String(req.body.steamUsername || '').trim().slice(0, 80);

    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(login)) return res.status(400).json({ error: 'Логин: 3–32 символа, латиница, цифры, точка, дефис или подчёркивание.' });
    if (password.length < 8) return res.status(400).json({ error: 'Пароль должен содержать минимум 8 символов.' });
    if (!nickname || nickname.length > 40) return res.status(400).json({ error: 'Укажите ник до 40 символов.' });

    const hash = await bcrypt.hash(password, 12);
    const result = await run(`INSERT INTO users
      (login, password_hash, nickname, role, access_level, position, position_id, department, server_scope, status, approved,
       discord_id, discord_username, steam_id, steam_username)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [login, hash, nickname, role, accessLevel, position, positionId, department, serverScope, status, approved,
        discordId, discordUsername, steamId, steamUsername]);
    await audit(req.user.id, 'user_created', result.id, { role, accessLevel, approved, serverScope });
    res.status(201).json({ user: serializeUser(await userById(result.id), req.user) });
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) return res.status(409).json({ error: 'Логин, Discord или Steam уже привязан к другому аккаунту.' });
    console.error(error);
    res.status(500).json({ error: 'Не удалось создать сотрудника.' });
  }
});

app.patch('/api/users/:id', auth, requireRoles('admin', 'curator'), async (req, res) => {
  try {
    const targetId = Number(req.params.id);
    const target = await userById(targetId);
    if (!target) return res.status(404).json({ error: 'Сотрудник не найден.' });
    if (req.user.role === 'curator' && !curatorCanManageTarget(req.user, target)) {
      return res.status(403).json({ error: 'Куратор может изменять только участников более низкого уровня на назначенном ему сервере.' });
    }

    const nickname = String(req.body.nickname ?? target.nickname).trim().slice(0, 40);
    let position = target.position || '';
    let positionId = target.position_id ? Number(target.position_id) : null;
    const positionChangeRequested = Object.prototype.hasOwnProperty.call(req.body, 'positionId');
    if (positionChangeRequested) {
      if (req.user.role !== 'admin') return res.status(403).json({ error: 'Только администратор может менять должность.' });
      const requestedPositionId = Number(req.body.positionId || 0);
      const positionRow = requestedPositionId ? await get('SELECT id, name FROM positions WHERE id=?', [requestedPositionId]) : null;
      if (requestedPositionId && !positionRow) return res.status(400).json({ error: 'Выбранная должность не существует.' });
      positionId = positionRow ? Number(positionRow.id) : null;
      position = positionRow?.name || '';
    }
    let role = req.body.role ?? target.role;
    if (!['admin', 'curator', 'member'].includes(role)) role = target.role;
    let accessLevel = Number(req.body.accessLevel ?? target.access_level);
    accessLevel = Math.max(0, Math.min(6, accessLevel));
    if (role === 'admin') accessLevel = 6;
    const requestedServerScope = normalizeServerScope(req.body.serverScope || req.body.department, normalizeServerScope(target.server_scope || target.department));
    if (req.user.role === 'curator' && requestedServerScope !== normalizeServerScope(target.server_scope || target.department)) {
      return res.status(403).json({ error: 'Только администратор сайта может менять назначенный сервер.' });
    }
    const serverScope = req.user.role === 'admin' ? requestedServerScope : normalizeServerScope(target.server_scope || target.department);
    const department = serverScopeLabel(serverScope);
    const strict = clampWarning(req.body.strictReprimands ?? target.strict_reprimands);
    const verbal = clampWarning(req.body.verbalWarnings ?? target.verbal_warnings);
    const approved = req.body.approved === undefined ? Number(target.approved) : (req.body.approved ? 1 : 0);
    const status = normalizedPersonnelStatus(approved, req.body.status ?? target.status);
    const discordId = String(req.body.discordId ?? target.discord_id ?? '').trim();
    const discordUsername = String(req.body.discordUsername ?? target.discord_username ?? '').trim().slice(0, 80);
    const steamId = normalizeSteamId(req.body.steamId ?? target.steam_id ?? '');
    const steamUsername = String(req.body.steamUsername ?? target.steam_username ?? '').trim().slice(0, 80);

    if (strict === null || verbal === null) return res.status(400).json({ error: 'Количество предупреждений должно быть от 0 до 3.' });
    if (req.user.role === 'curator' && role !== target.role) return res.status(403).json({ error: 'Куратор не может менять системные роли.' });
    if (req.user.role === 'curator' && accessLevel >= Number(req.user.access_level)) return res.status(403).json({ error: 'Куратор не может выдать уровень не ниже собственного.' });
    if (target.role === 'admin' && role !== 'admin') {
      const adminCount = await get("SELECT COUNT(*) AS count FROM users WHERE role='admin'");
      if (Number(adminCount.count) <= 1) return res.status(409).json({ error: 'В системе должен остаться хотя бы один администратор.' });
    }

    await run(`UPDATE users SET nickname=?, position=?, position_id=?, department=?, server_scope=?, status=?, role=?, access_level=?,
      strict_reprimands=?, verbal_warnings=?, approved=?, discord_id=?, discord_username=?,
      steam_id=?, steam_username=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`,
      [nickname, position, positionId, department, serverScope, status, role, accessLevel, strict, verbal, approved,
        discordId, discordUsername, steamId, steamUsername, targetId]);

    if (req.body.password) {
      const password = String(req.body.password);
      if (password.length < 8) return res.status(400).json({ error: 'Новый пароль должен содержать минимум 8 символов.' });
      await run('UPDATE users SET password_hash=? WHERE id=?', [await bcrypt.hash(password, 12), targetId]);
    }

    await audit(req.user.id, 'user_updated', targetId, { role, accessLevel, strict, verbal, approved, serverScope });
    const dossierChanges = [];
    if (String(target.position || '') !== String(position || '')) dossierChanges.push(`Должность: ${target.position || 'не назначена'} → ${position || 'не назначена'}`);
    if (normalizeServerScope(target.server_scope || target.department) !== serverScope) dossierChanges.push(`Сервер: ${serverScopeLabel(target.server_scope || target.department)} → ${serverScopeLabel(serverScope)}`);
    if (target.role !== role) dossierChanges.push(`Системная роль: ${target.role} → ${role}`);
    if (Number(target.access_level) !== Number(accessLevel)) dossierChanges.push(`Уровень допуска: ${target.access_level} → ${accessLevel}`);
    if (Number(target.approved) !== Number(approved)) dossierChanges.push(approved ? 'Аккаунт подтверждён' : 'Подтверждение аккаунта снято');
    if (String(target.status || '') !== String(status || '')) dossierChanges.push(`Статус: ${target.status || '—'} → ${status || '—'}`);
    if (dossierChanges.length) {
      await pushNotification(targetId, 'role_changed', 'Данные вашего досье изменены',
        `${dossierChanges.join('\n')}\nИзменил: ${req.user.nickname}`, req.user.id,
        { changes: dossierChanges });
    }
    res.json({ user: serializeUser(await userById(targetId), req.user) });
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) return res.status(409).json({ error: 'Discord или Steam уже привязан к другому аккаунту.' });
    console.error(error);
    res.status(500).json({ error: 'Не удалось обновить сотрудника.' });
  }
});

app.delete('/api/users/:id', auth, requireRoles('admin'), async (req, res) => {
  const targetId = Number(req.params.id);
  if (targetId === req.user.id) return res.status(400).json({ error: 'Нельзя удалить собственную учётную запись.' });
  const target = await userById(targetId);
  if (!target) return res.status(404).json({ error: 'Сотрудник не найден.' });
  if (target.role === 'admin') {
    const adminCount = await get("SELECT COUNT(*) AS count FROM users WHERE role='admin'");
    if (Number(adminCount.count) <= 1) return res.status(409).json({ error: 'Нельзя удалить последнего администратора.' });
  }
  await audit(req.user.id, 'user_deleted', targetId, { nickname: target.nickname });
  await run('DELETE FROM users WHERE id=?', [targetId]);
  res.json({ ok: true });
});

app.post('/api/users/:id/avatar', auth, upload.single('avatar'), async (req, res) => {
  try {
    const targetId = Number(req.params.id);
    if (targetId !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Недостаточно прав.' });
    }
    const target = await userById(targetId);
    if (!target) return res.status(404).json({ error: 'Сотрудник не найден.' });
    if (!req.file) return res.status(400).json({ error: 'Файл не выбран.' });

    const avatar = `/uploads/${req.file.filename}`;
    await run('UPDATE users SET avatar=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [avatar, targetId]);
    await audit(req.user.id, 'avatar_updated', targetId, {});
    res.json({ user: serializeUser(await userById(targetId), req.user) });
  } catch (error) {
    console.error(error);
    res.status(400).json({ error: error.message || 'Не удалось загрузить аватар.' });
  }
});

app.post('/api/users/:id/discipline', auth, requireRoles('admin', 'curator'), async (req, res) => {
  try {
    const targetId = Number(req.params.id);
    const target = await userById(targetId);
    if (!target) return res.status(404).json({ error: 'Сотрудник не найден.' });
    if (req.user.role === 'curator' && !curatorCanManageTarget(req.user, target)) {
      return res.status(403).json({ error: 'Куратор может выдавать предупреждения только участникам более низкого уровня на назначенном ему сервере.' });
    }
    const type = req.body.type === 'strict' ? 'strict' : 'verbal';
    const reason = String(req.body.reason || '').trim().slice(0, 300);
    const comment = String(req.body.comment || '').trim().slice(0, 1000);
    if (!reason) return res.status(400).json({ error: 'Укажите причину.' });
    const current = type === 'strict' ? target.strict_reprimands : target.verbal_warnings;
    if (current >= 3) return res.status(400).json({ error: 'У сотрудника уже максимальное количество предупреждений этого типа.' });

    const result = await run(`INSERT INTO disciplinary_actions
      (user_id, type, reason, comment, issued_by) VALUES (?, ?, ?, ?, ?)`,
      [targetId, type, reason, comment, req.user.id]);
    if (type === 'strict') await run('UPDATE users SET strict_reprimands=strict_reprimands+1 WHERE id=?', [targetId]);
    else await run('UPDATE users SET verbal_warnings=verbal_warnings+1 WHERE id=?', [targetId]);
    await audit(req.user.id, 'discipline_issued', targetId, { type, reason, actionId: result.id });
    const warningLabel = type === 'strict' ? 'строгое предупреждение' : 'устное предупреждение';
    await pushNotification(targetId, 'warning', `Получено ${warningLabel}`,
      `Причина: ${reason}${comment ? `\nКомментарий: ${comment}` : ''}\nВыдал: ${req.user.nickname}`,
      req.user.id, { actionId: result.id, warningType: type });
    res.status(201).json({ ok: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Не удалось выдать предупреждение.' });
  }
});

app.delete('/api/discipline/:id', auth, requireRoles('admin', 'curator'), async (req, res) => {
  try {
    const action = await get('SELECT * FROM disciplinary_actions WHERE id=?', [Number(req.params.id)]);
    if (!action || action.status !== 'active') return res.status(404).json({ error: 'Активное предупреждение не найдено.' });
    const target = await userById(action.user_id);
    if (req.user.role === 'curator' && !curatorCanManageTarget(req.user, target)) {
      return res.status(403).json({ error: 'Куратор может снимать предупреждения только на назначенном ему сервере.' });
    }
    await run("UPDATE disciplinary_actions SET status='removed', removed_at=CURRENT_TIMESTAMP WHERE id=?", [action.id]);
    if (action.type === 'strict') {
      await run('UPDATE users SET strict_reprimands=MAX(strict_reprimands-1,0) WHERE id=?', [action.user_id]);
    } else {
      await run('UPDATE users SET verbal_warnings=MAX(verbal_warnings-1,0) WHERE id=?', [action.user_id]);
    }
    await audit(req.user.id, 'discipline_removed', action.user_id, { actionId: action.id, type: action.type });
    const warningLabel = action.type === 'strict' ? 'Строгое предупреждение' : 'Устное предупреждение';
    await pushNotification(action.user_id, 'warning_removed', `${warningLabel} снято`,
      `Предупреждение снято.\nПервоначальная причина: ${action.reason}\nСнял: ${req.user.nickname}`,
      req.user.id, { actionId: action.id, warningType: action.type });
    res.json({ ok: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Не удалось снять предупреждение.' });
  }
});

app.get('/api/events', auth, requireApproved, async (req, res) => {
  const limit = Math.max(1, Math.min(200, Number(req.query.limit || 100)));
  const events = await all(`
    SELECT e.event_uid, e.server_id, e.server_scope, e.name, e.host_steam_id, e.started_at, e.finished_at,
           e.duration_seconds, e.duration_minutes, e.participant_count, e.preparation_seconds, e.preparation_minutes,
           e.helper_count, e.core_points, e.preparation_points, e.helper_points, e.formula_version,
           e.points_awarded, e.position_points, e.duration_points, e.roleplay_points, e.roleplay_level, e.status, e.cancellation_reason,
           u.id AS host_user_id, u.nickname AS host_name, u.position AS host_position,
           u.discord_id AS host_discord_id
    FROM events e LEFT JOIN users u ON u.id=e.host_user_id
    ORDER BY e.id DESC LIMIT ?
  `, [limit]);
  res.json({ events });
});

app.get('/api/ranking', auth, requireApproved, async (_req, res) => {
  const users = await all(`
    SELECT u.id, u.nickname, u.avatar, u.position, u.access_level, u.admin_points AS event_points, u.status, u.approved,
      COUNT(CASE WHEN e.status='completed' THEN 1 END) AS event_count,
      COALESCE(SUM(CASE WHEN e.status='completed' THEN e.duration_seconds ELSE 0 END),0) AS total_event_seconds
    FROM users u LEFT JOIN events e ON e.host_user_id=u.id
    WHERE u.approved=1
    GROUP BY u.id
    ORDER BY CASE WHEN u.status='Деактивирован' THEN 1 ELSE 0 END,
      u.admin_points DESC, event_count DESC, u.nickname COLLATE NOCASE
    LIMIT 100
  `);
  res.json({ users });
});

app.get('/api/shop', auth, requireApproved, async (req, res) => {
  const user = await userById(req.user.id);
  const purchases = await all(`
    SELECT sp.*, issuer.nickname AS issuer_name
    FROM shop_purchases sp
    LEFT JOIN users issuer ON issuer.id=sp.issued_by
    WHERE sp.user_id=? ORDER BY sp.id DESC LIMIT 100`, [req.user.id]);
  const managerPurchases = req.user.role === 'admin' ? await all(`
    SELECT sp.*, buyer.nickname AS buyer_name, buyer.discord_id, buyer.discord_username,
      buyer.steam_id, buyer.steam_username, buyer.server_scope,
      issuer.nickname AS issuer_name
    FROM shop_purchases sp
    JOIN users buyer ON buyer.id=sp.user_id
    LEFT JOIN users issuer ON issuer.id=sp.issued_by
    ORDER BY CASE sp.status WHEN 'pending' THEN 0 ELSE 1 END, sp.id DESC LIMIT 300`) : [];
  res.json({
    development: false,
    balance: Number(user.admin_points || 0),
    items: SHOP_ITEMS,
    purchases,
    managerPurchases,
    canFulfill: req.user.role === 'admin',
    message: 'Покупки не выдаются автоматически. После оплаты администратор сайта проверит заказ и выдаст награду вручную.'
  });
});

app.post('/api/shop/purchases', auth, requireApproved, async (req, res) => {
  try {
    const itemId = String(req.body.itemId || '').trim();
    const item = SHOP_ITEMS.find(entry => entry.id === itemId);
    if (!item) return res.status(404).json({ error: 'Товар не найден.' });

    await run('BEGIN IMMEDIATE');
    let purchaseId;
    let balance;
    try {
      const buyer = await userById(req.user.id);
      const currentBalance = Number(buyer?.admin_points || 0);
      if (currentBalance < item.price) {
        await run('ROLLBACK');
        return res.status(409).json({ error: `Недостаточно баллов. Нужно ${item.price} Б, доступно ${currentBalance} Б.` });
      }
      balance = roundToHalf(currentBalance - item.price);
      await run('UPDATE users SET admin_points=?, event_points=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [balance, balance, req.user.id]);
      const purchase = await run(`INSERT INTO shop_purchases
        (user_id, item_id, item_name, price, duration_months, status)
        VALUES (?, ?, ?, ?, ?, 'pending')`, [req.user.id, item.id, item.name, item.price, item.durationMonths]);
      purchaseId = purchase.id;
      await run(`INSERT INTO admin_point_transactions (user_id, amount, balance_after, reason, actor_id)
        VALUES (?, ?, ?, ?, ?)`, [req.user.id, -item.price, balance, `Покупка «${item.name}» на ${item.durationMonths} месяц`, req.user.id]);
      await run('COMMIT');
    } catch (error) {
      try { await run('ROLLBACK'); } catch {}
      throw error;
    }

    await audit(req.user.id, 'shop_purchase_created', req.user.id, { purchaseId, itemId: item.id, itemName: item.name, price: item.price });
    const admins = await all("SELECT id FROM users WHERE role='admin' AND approved=1 AND status<>'Деактивирован'");
    for (const admin of admins) {
      await pushNotification(admin.id, 'shop_purchase', 'Новая покупка в магазине',
        `${req.user.nickname} купил «${item.name}» на ${item.durationMonths} месяц.
Стоимость: ${item.price} Б.
Заказ №${purchaseId} ожидает ручной выдачи.`,
        req.user.id, { purchaseId, itemId: item.id, itemName: item.name, price: item.price });
    }
    res.status(201).json({ ok: true, purchaseId, balance });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Не удалось оформить покупку.' });
  }
});

app.patch('/api/shop/purchases/:id/issue', auth, requireRoles('admin'), async (req, res) => {
  try {
    const purchaseId = Number(req.params.id);
    const note = String(req.body.note || '').replace(/\s+/g, ' ').trim().slice(0, 500);
    const purchase = await get("SELECT * FROM shop_purchases WHERE id=? AND status='pending'", [purchaseId]);
    if (!purchase) return res.status(404).json({ error: 'Ожидающий заказ не найден.' });
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt);
    expiresAt.setUTCMonth(expiresAt.getUTCMonth() + Math.max(1, Number(purchase.duration_months || 1)));
    await run(`UPDATE shop_purchases SET status='issued', note=?, issued_by=?, issued_at=?, expires_at=? WHERE id=? AND status='pending'`,
      [note, req.user.id, issuedAt.toISOString(), expiresAt.toISOString(), purchaseId]);
    await audit(req.user.id, 'shop_purchase_issued', purchase.user_id, { purchaseId, itemName: purchase.item_name, expiresAt: expiresAt.toISOString(), note });
    await pushNotification(purchase.user_id, 'shop_issued', 'Товар подтверждён и выдан',
      `Администратор нажал «Всё готово» и подтвердил выдачу «${purchase.item_name}».
Срок: 1 месяц, до ${expiresAt.toISOString()}.${note ? `
Комментарий: ${note}` : ''}`,
      req.user.id, { purchaseId, itemName: purchase.item_name, expiresAt: expiresAt.toISOString(), note });
    res.json({ ok: true, issuedAt: issuedAt.toISOString(), expiresAt: expiresAt.toISOString() });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Не удалось отметить покупку выданной.' });
  }
});

app.post('/api/events/:uid/points', auth, requireRoles('admin'), async (req, res) => {
  try {
    const event = await get('SELECT * FROM events WHERE event_uid=?', [req.params.uid]);
    if (!event) return res.status(404).json({ error: 'Ивент не найден.' });
    if (!event.host_user_id) return res.status(400).json({ error: 'Организатор не привязан к аккаунту.' });
    const rawPoints = Number(req.body.points);
    if (!isHalfStep(rawPoints) || rawPoints < 0 || rawPoints > 1000000) {
      return res.status(400).json({ error: 'Баллы должны быть числом от 0 до 1 000 000 с шагом 0,5.' });
    }
    const newPoints = roundToHalf(rawPoints);
    const delta = roundToHalf(newPoints - Number(event.points_awarded || 0));
    const target = await userById(event.host_user_id);
    const currentBalance = Number(target?.admin_points || 0);
    const nextBalance = roundToHalf(Math.max(0, currentBalance + delta));
    const balanceDelta = roundToHalf(nextBalance - currentBalance);
    await run('BEGIN IMMEDIATE');
    try {
      await run('UPDATE events SET points_awarded=? WHERE id=?', [newPoints, event.id]);
      await run('UPDATE users SET admin_points=?, event_points=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [nextBalance, nextBalance, event.host_user_id]);
      await run(`INSERT INTO point_transactions (user_id, event_id, amount, reason, actor_id)
        VALUES (?, ?, ?, ?, ?)`, [event.host_user_id, event.id, balanceDelta, 'Ручная корректировка Админ-баллов', req.user.id]);
      if (balanceDelta) await run(`INSERT INTO admin_point_transactions (user_id, amount, balance_after, reason, actor_id)
        VALUES (?, ?, ?, ?, ?)`, [event.host_user_id, balanceDelta, nextBalance, 'Ручная корректировка баллов за ивент', req.user.id]);
      await run('COMMIT');
    } catch (error) {
      await run('ROLLBACK');
      throw error;
    }
    await audit(req.user.id, 'event_points_adjusted', event.host_user_id, { eventUid: event.event_uid, from: event.points_awarded, to: newPoints });
    if (balanceDelta) {
      await pushNotification(event.host_user_id, balanceDelta > 0 ? 'points_added' : 'points_removed',
        balanceDelta > 0 ? `Начислено ${balanceDelta} Админ-баллов` : `Списано ${Math.abs(balanceDelta)} Админ-баллов`,
        `Причина: корректировка ивента «${event.name}»\nИзменил: ${req.user.nickname}\nТекущий баланс: ${nextBalance} Б`,
        req.user.id, { amount: balanceDelta, balance: nextBalance, eventUid: event.event_uid });
    }
    res.json({ ok: true, points: newPoints });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Не удалось изменить баллы.' });
  }
});

app.get('/api/promotion-requests', auth, async (req, res) => {
  const where = req.user.role === 'admin' ? '' : 'WHERE pr.user_id=?';
  const params = req.user.role === 'admin' ? [] : [req.user.id];
  const requests = await all(`
    SELECT pr.*, u.nickname, u.role, u.position AS current_position, u.admin_points,
      reviewer.nickname AS reviewer_name
    FROM promotion_requests pr
    JOIN users u ON u.id=pr.user_id
    LEFT JOIN users reviewer ON reviewer.id=pr.reviewer_id
    ${where}
    ORDER BY CASE pr.status WHEN 'pending' THEN 0 ELSE 1 END, pr.id DESC
    LIMIT 200`, params);
  res.json({ requests });
});

app.post('/api/promotion-requests', auth, requireApproved, async (req, res) => {
  try {
    const user = await userById(req.user.id);
    const pending = await get("SELECT id FROM promotion_requests WHERE user_id=? AND status='pending'", [user.id]);
    const cooldownUntil = await promotionCooldownUntil(user.id);
    const info = promotionInfo(user, pending || null, cooldownUntil);
    if (pending) return res.status(409).json({ error: 'У вас уже есть рапорт на рассмотрении.' });
    if (!info.nextPosition) return res.status(400).json({ error: 'Для текущей должности следующая ступень не настроена.' });
    if (info.cooldownActive) return res.status(429).json({ error: `После отклонения действует КД до ${info.cooldownUntil}.` });
    const justification = String(req.body.justification || '').replace(/\s+/g, ' ').trim().slice(0, 1200);
    const result = await run(`INSERT INTO promotion_requests
      (user_id, from_position, to_position, required_points, points_snapshot, justification)
      VALUES (?, ?, ?, 0, ?, ?)`, [user.id, user.position || '', info.nextPosition, info.points, justification]);
    await audit(user.id, 'promotion_requested', user.id, { requestId: result.id, toPosition: info.nextPosition });
    res.status(201).json({ ok: true, requestId: result.id });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Не удалось подать рапорт.' });
  }
});

app.patch('/api/promotion-requests/:id', auth, requireRoles('admin'), async (req, res) => {
  try {
    const requestId = Number(req.params.id);
    const decision = String(req.body.decision || '');
    const comment = String(req.body.comment || '').replace(/\s+/g, ' ').trim().slice(0, 500);
    if (!['approved', 'rejected'].includes(decision)) return res.status(400).json({ error: 'Неизвестное решение.' });
    if (decision === 'rejected' && comment.length < 3) {
      return res.status(400).json({ error: 'При отклонении обязательно укажите причину.' });
    }
    const report = await get("SELECT * FROM promotion_requests WHERE id=? AND status='pending'", [requestId]);
    if (!report) return res.status(404).json({ error: 'Активный рапорт не найден.' });
    const user = await userById(report.user_id);
    if (!user) return res.status(404).json({ error: 'Сотрудник не найден.' });
    const reviewedAt = new Date().toISOString();
    await run('BEGIN IMMEDIATE');
    try {
      if (decision === 'approved') {
        const position = await get('SELECT id, name FROM positions WHERE name=? COLLATE NOCASE', [report.to_position]);
        if (!position) throw new Error('Целевая должность отсутствует в справочнике.');
        await run('UPDATE users SET position=?, position_id=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [position.name, position.id, report.user_id]);
      }
      await run(`UPDATE promotion_requests SET status=?, comment=?, reviewer_id=?, reviewed_at=? WHERE id=?`,
        [decision, comment, req.user.id, reviewedAt, requestId]);
      await run('COMMIT');
    } catch (error) {
      await run('ROLLBACK');
      throw error;
    }
    await audit(req.user.id, decision === 'approved' ? 'promotion_approved' : 'promotion_rejected', report.user_id,
      { requestId, toPosition: report.to_position, comment });
    if (decision === 'approved') {
      await pushNotification(report.user_id, 'promotion_success', 'Ваш рапорт одобрен',
        `Поздравляем! Рапорт «${report.from_position || 'Без должности'} → ${report.to_position}» одобрен.\nНовая должность: ${report.to_position}\nРешение принял: ${req.user.nickname}${comment ? `\nКомментарий: ${comment}` : ''}`,
        req.user.id, { requestId, fromPosition: report.from_position, toPosition: report.to_position });
    } else {
      const cooldownUntil = new Date(new Date(reviewedAt).getTime() + PROMOTION_REJECTION_COOLDOWN_MS).toISOString();
      await pushNotification(report.user_id, 'promotion_rejected', 'Ваш рапорт отклонён',
        `Рапорт «${report.from_position || 'Без должности'} → ${report.to_position}» отклонён.\nПричина: ${comment}\nРассмотрел: ${req.user.nickname}\nКД на повторную заявку: 1 день, до ${cooldownUntil}.`,
        req.user.id, { requestId, fromPosition: report.from_position, toPosition: report.to_position, reason: comment, cooldownUntil });
    }
    res.json({ ok: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message || 'Не удалось обработать рапорт.' });
  }
});

app.post('/api/admin/points', auth, requireRoles('admin'), async (req, res) => {
  try {
    const userId = Number(req.body.userId);
    const amount = Number(req.body.amount);
    const reason = String(req.body.reason || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount * 2 - Math.round(amount * 2)) > 1e-9) {
      return res.status(400).json({ error: 'Укажите ненулевое числовое изменение с шагом 0,5.' });
    }
    if (reason.length < 3) return res.status(400).json({ error: 'Укажите причину начисления или списания.' });
    const target = await userById(userId);
    if (!target) return res.status(404).json({ error: 'Сотрудник не найден.' });
    const current = Number(target.admin_points || 0);
    const balance = roundToHalf(Math.max(0, current + amount));
    const applied = roundToHalf(balance - current);
    if (!applied) return res.status(400).json({ error: 'Баланс уже равен нулю.' });
    await run('BEGIN IMMEDIATE');
    try {
      await run('UPDATE users SET admin_points=?, event_points=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [balance, balance, userId]);
      await run(`INSERT INTO admin_point_transactions (user_id, amount, balance_after, reason, actor_id)
        VALUES (?, ?, ?, ?, ?)`, [userId, applied, balance, reason, req.user.id]);
      await run('COMMIT');
    } catch (error) {
      await run('ROLLBACK');
      throw error;
    }
    await audit(req.user.id, 'admin_points_changed', userId, { amount: applied, balance, reason });
    await pushNotification(userId, applied > 0 ? 'points_added' : 'points_removed',
      applied > 0 ? `Начислено ${applied} Админ-баллов` : `Списано ${Math.abs(applied)} Админ-баллов`,
      `Причина: ${reason}\n${applied > 0 ? 'Выдал' : 'Списал'}: ${req.user.nickname}\nТекущий баланс: ${balance} Б`,
      req.user.id, { amount: applied, balance, reason });
    res.json({ ok: true, balance, amount: applied });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Не удалось изменить баллы.' });
  }
});

app.get('/api/admin/points/history', auth, async (req, res) => {
  const requestedUserId = Number(req.query.userId || req.user.id);
  if (requestedUserId !== Number(req.user.id) && req.user.role !== 'admin') return res.status(403).json({ error: 'Недостаточно прав.' });
  const transactions = await all(`
    SELECT t.id, t.amount, t.balance_after, t.reason, t.created_at,
      actor.nickname AS actor_name, u.nickname AS user_name
    FROM admin_point_transactions t
    JOIN users u ON u.id=t.user_id
    LEFT JOIN users actor ON actor.id=t.actor_id
    WHERE t.user_id=? ORDER BY t.id DESC LIMIT 100`, [requestedUserId]);
  res.json({ transactions });
});

app.get('/api/notifications', auth, async (req, res) => {
  const limit = Math.max(1, Math.min(100, Number(req.query.limit || 50)));
  const notifications = await all(`
    SELECT n.id, n.type, n.title, n.message, n.metadata, n.is_read, n.created_at,
      actor.nickname AS actor_name
    FROM notifications n
    LEFT JOIN users actor ON actor.id=n.actor_id
    WHERE n.user_id=?
    ORDER BY n.id DESC LIMIT ?`, [req.user.id, limit]);
  const unread = await get('SELECT COUNT(*) AS count FROM notifications WHERE user_id=? AND is_read=0', [req.user.id]);
  res.json({ notifications, unreadCount: Number(unread?.count || 0) });
});

app.patch('/api/notifications/:id/read', auth, async (req, res) => {
  const notificationId = Number(req.params.id);
  const result = await run('UPDATE notifications SET is_read=1 WHERE id=? AND user_id=?', [notificationId, req.user.id]);
  if (!result.changes) return res.status(404).json({ error: 'Уведомление не найдено.' });
  const unread = await get('SELECT COUNT(*) AS count FROM notifications WHERE user_id=? AND is_read=0', [req.user.id]);
  res.json({ ok: true, unreadCount: Number(unread?.count || 0) });
});

app.post('/api/notifications/read-all', auth, async (req, res) => {
  await run('UPDATE notifications SET is_read=1 WHERE user_id=? AND is_read=0', [req.user.id]);
  res.json({ ok: true, unreadCount: 0 });
});

app.get('/api/integrations/status', auth, async (req, res) => {
  const user = await userById(req.user.id);
  const inviteUrl = process.env.DISCORD_CLIENT_ID
    ? `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(process.env.DISCORD_CLIENT_ID)}&permissions=84992&scope=bot%20applications.commands`
    : '';
  res.json({
    discord: { linked: Boolean(user.discord_id), username: user.discord_username || '', enabled: Boolean(process.env.DISCORD_CLIENT_ID && process.env.DISCORD_CLIENT_SECRET) },
    steam: { linked: Boolean(user.steam_id), username: user.steam_username || '', enabled: true },
    bot: { configured: Boolean(process.env.DISCORD_BOT_TOKEN), inviteUrl: req.user.role === 'admin' ? inviteUrl : '' }
  });
});

app.get('/api/integrations/discord/start', auth, (req, res) => {
  if (!process.env.DISCORD_CLIENT_ID || !process.env.DISCORD_CLIENT_SECRET) {
    return res.status(503).send('Discord OAuth не настроен.');
  }
  const redirectUri = `${baseUrl(req)}/api/integrations/discord/callback`;
  const state = jwt.sign({ purpose: 'discord-link', userId: req.user.id }, JWT_SECRET, { expiresIn: '10m' });
  const params = new URLSearchParams({
    client_id: process.env.DISCORD_CLIENT_ID,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: 'identify',
    state
  });
  res.redirect(`https://discord.com/oauth2/authorize?${params.toString()}`);
});

app.get('/api/integrations/discord/callback', async (req, res) => {
  try {
    const payload = jwt.verify(String(req.query.state || ''), JWT_SECRET);
    if (payload.purpose !== 'discord-link') throw new Error('invalid state');
    const redirectUri = `${baseUrl(req)}/api/integrations/discord/callback`;
    const tokenResponse = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.DISCORD_CLIENT_ID,
        client_secret: process.env.DISCORD_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code: String(req.query.code || ''),
        redirect_uri: redirectUri
      })
    });
    if (!tokenResponse.ok) throw new Error(`discord token ${tokenResponse.status}`);
    const token = await tokenResponse.json();
    const userResponse = await fetch('https://discord.com/api/users/@me', {
      headers: { Authorization: `Bearer ${token.access_token}` }
    });
    if (!userResponse.ok) throw new Error(`discord user ${userResponse.status}`);
    const discordUser = await userResponse.json();
    const avatar = discordUser.avatar
      ? `https://cdn.discordapp.com/avatars/${discordUser.id}/${discordUser.avatar}.png?size=256`
      : '';
    await run(`UPDATE users SET discord_id=?, discord_username=?, discord_avatar=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`,
      [discordUser.id, discordUser.global_name || discordUser.username, avatar, payload.userId]);
    await audit(payload.userId, 'discord_linked', payload.userId, { discordId: discordUser.id });
    res.redirect('/?integration=discord-ok#profile');
  } catch (error) {
    console.error('Discord OAuth:', error);
    res.redirect('/?integration=discord-error#profile');
  }
});

app.get('/api/integrations/steam/start', auth, (req, res) => {
  const callback = `${baseUrl(req)}/api/integrations/steam/callback`;
  const state = jwt.sign({ purpose: 'steam-link', userId: req.user.id }, JWT_SECRET, { expiresIn: '10m' });
  const returnTo = `${callback}?state=${encodeURIComponent(state)}`;
  const params = new URLSearchParams({
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'checkid_setup',
    'openid.return_to': returnTo,
    'openid.realm': baseUrl(req),
    'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
    'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select'
  });
  res.redirect(`https://steamcommunity.com/openid/login?${params.toString()}`);
});

app.get('/api/integrations/steam/callback', async (req, res) => {
  try {
    const payload = jwt.verify(String(req.query.state || ''), JWT_SECRET);
    if (payload.purpose !== 'steam-link') throw new Error('invalid state');
    const verifyParams = new URLSearchParams();
    for (const [key, value] of Object.entries(req.query)) {
      if (key.startsWith('openid.') && typeof value === 'string') verifyParams.set(key, value);
    }
    verifyParams.set('openid.mode', 'check_authentication');
    const verifyResponse = await fetch('https://steamcommunity.com/openid/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: verifyParams
    });
    const verifyText = await verifyResponse.text();
    if (!verifyText.includes('is_valid:true')) throw new Error('Steam OpenID validation failed');
    const claimedId = String(req.query['openid.claimed_id'] || '');
    const steamId = claimedId.match(/\/id\/(\d+)$/)?.[1];
    if (!steamId) throw new Error('Steam ID missing');

    let steamUsername = steamId;
    let steamAvatar = '';
    if (process.env.STEAM_WEB_API_KEY) {
      const profileResponse = await fetch(`https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?key=${encodeURIComponent(process.env.STEAM_WEB_API_KEY)}&steamids=${steamId}`);
      if (profileResponse.ok) {
        const profile = (await profileResponse.json())?.response?.players?.[0];
        if (profile) {
          steamUsername = profile.personaname || steamId;
          steamAvatar = profile.avatarfull || profile.avatar || '';
        }
      }
    }

    await run(`UPDATE users SET steam_id=?, steam_username=?, steam_avatar=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`,
      [steamId, steamUsername, steamAvatar, payload.userId]);
    await audit(payload.userId, 'steam_linked', payload.userId, { steamId });
    res.redirect('/?integration=steam-ok#profile');
  } catch (error) {
    console.error('Steam OpenID:', error);
    res.redirect('/?integration=steam-error#profile');
  }
});

app.post('/api/integrations/:provider/unlink', auth, async (req, res) => {
  const provider = req.params.provider;
  if (provider === 'discord') {
    await run("UPDATE users SET discord_id='', discord_username='', discord_avatar='', updated_at=CURRENT_TIMESTAMP WHERE id=?", [req.user.id]);
    await audit(req.user.id, 'discord_unlinked', req.user.id, {});
  } else if (provider === 'steam') {
    await run("UPDATE users SET steam_id='', steam_username='', steam_avatar='', updated_at=CURRENT_TIMESTAMP WHERE id=?", [req.user.id]);
    await audit(req.user.id, 'steam_unlinked', req.user.id, {});
  } else {
    return res.status(400).json({ error: 'Неизвестная интеграция.' });
  }
  res.json({ ok: true });
});

app.post('/api/game/events/start', gameLimiter, gameAuth, async (req, res) => {
  try {
    const serverId = String(req.body.serverId || '').trim().slice(0, 80);
    const serverScope = normalizeServerScope(req.body.serverScope || req.body.serverGroup || serverId, SERVER_SCOPES.ONLY_EVENTS);
    const eventName = String(req.body.eventName || '').trim().slice(0, 120);
    const hostSteamId = normalizeSteamId(req.body.hostSteamId);
    const requestedUid = String(req.body.eventId || '').trim().slice(0, 120);
    const eventUid = requestedUid || crypto.randomUUID();
    const startedAt = req.body.startedAt && !Number.isNaN(Date.parse(req.body.startedAt))
      ? new Date(req.body.startedAt).toISOString()
      : new Date().toISOString();
    if (!serverId || !eventName || !hostSteamId) {
      return res.status(400).json({ error: 'Нужны serverId, eventName и hostSteamId.' });
    }

    const duplicate = await get('SELECT * FROM events WHERE event_uid=?', [eventUid]);
    if (duplicate) return res.json({ success: true, eventId: duplicate.event_uid, duplicate: true });
    const active = await get("SELECT event_uid FROM events WHERE server_id=? AND status='active' LIMIT 1", [serverId]);
    if (active) return res.status(409).json({ error: 'На этом сервере уже проводится ивент.', activeEventId: active.event_uid });

    const host = await userBySteamId(hostSteamId);
    const result = await run(`INSERT INTO events
      (event_uid, server_id, server_scope, name, host_user_id, host_steam_id, started_at, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`,
      [eventUid, serverId, serverScope, eventName, host?.id || null, hostSteamId, startedAt]);
    await audit(host?.id || null, 'event_started', host?.id || null, { eventUid, serverId, serverScope, eventName, hostSteamId });

    const messageId = await notifyDiscordEventStarted({
      eventUid,
      serverId,
      serverScope,
      eventName,
      startedAt,
      hostName: host?.nickname || hostSteamId,
      hostPosition: host?.position || '',
      hostDiscordId: host?.discord_id || ''
    });
    if (messageId) await run('UPDATE events SET discord_message_id=? WHERE id=?', [messageId, result.id]);

    res.status(201).json({
      success: true,
      eventId: eventUid,
      hostLinked: Boolean(host),
      hostUserId: host?.id || null,
      hostName: host?.nickname || null,
      serverScope,
      serverLabel: serverScopeLabel(serverScope)
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Не удалось зарегистрировать начало ивента.' });
  }
});

app.post('/api/game/events/finish', gameLimiter, gameAuth, async (req, res) => {
  try {
    const eventUid = String(req.body.eventId || '').trim();
    const serverId = String(req.body.serverId || '').trim();
    const event = eventUid
      ? await get('SELECT * FROM events WHERE event_uid=?', [eventUid])
      : await get("SELECT * FROM events WHERE server_id=? AND status='active' ORDER BY id DESC LIMIT 1", [serverId]);
    if (!event) return res.status(404).json({ error: 'Активный ивент не найден.' });
    if (event.status !== 'active') {
      return res.json({ success: true, eventId: event.event_uid, duplicate: true, pointsAwarded: event.points_awarded });
    }

    const computed = Math.max(0, Math.floor((Date.now() - new Date(event.started_at).getTime()) / 1000));
    const supplied = Number(req.body.durationSeconds);
    const durationSeconds = Number.isFinite(supplied) && supplied >= 0 ? Math.floor(supplied) : computed;
    const roleplayLevel = normalizeRoleplayLevel(req.body.roleplayLevel || req.body.rpLevel || event.roleplay_level || 'NRP');
    if (!roleplayLevel) return res.status(400).json({ error: 'Уровень отыгровки должен быть NRP, LRP, MRP, HRP или FRP.' });

    const participantRaw = Number(req.body.participantCount ?? req.body.playerCount ?? req.body.peopleCount ?? 1);
    if (!Number.isFinite(participantRaw) || participantRaw < 1 || participantRaw > 200) {
      return res.status(400).json({ error: 'Количество людей должно быть от 1 до 200.' });
    }
    const participantCount = Math.floor(participantRaw);

    const preparationRaw = Number(req.body.preparationSeconds ?? req.body.prepSeconds ?? 0);
    if (!Number.isFinite(preparationRaw) || preparationRaw < 0 || preparationRaw > 86400) {
      return res.status(400).json({ error: 'Время подготовки должно быть от 0 до 86400 секунд.' });
    }
    const preparationSeconds = Math.floor(preparationRaw);

    const helpersRaw = Number(req.body.helperCount ?? req.body.helpers ?? 0);
    if (!Number.isFinite(helpersRaw) || helpersRaw < 0 || helpersRaw > 50) {
      return res.status(400).json({ error: 'Количество помощников должно быть от 0 до 50.' });
    }
    const helperCount = Math.floor(helpersRaw);

    const hostBefore = event.host_user_id ? await userById(event.host_user_id) : null;
    const positionPoints = await positionMinimumPoints(hostBefore);
    const roleplayPoints = ROLEPLAY_POINTS[roleplayLevel];
    const score = calculateEventScore({
      durationSeconds,
      participantCount,
      roleplayPoints,
      positionPoints,
      preparationSeconds,
      helperCount
    });
    const points = score.totalPoints;
    const finishedAt = req.body.finishedAt && !Number.isNaN(Date.parse(req.body.finishedAt))
      ? new Date(req.body.finishedAt).toISOString()
      : new Date().toISOString();

    await run('BEGIN IMMEDIATE');
    try {
      const updated = await run(`UPDATE events SET status='completed', finished_at=?, duration_seconds=?, duration_minutes=?,
        participant_count=?, preparation_seconds=?, preparation_minutes=?, helper_count=?, core_points=?, preparation_points=?, helper_points=?,
        formula_version='v3', points_awarded=?, position_points=?, duration_points=?, roleplay_points=?, roleplay_level=?
        WHERE id=? AND status='active'`, [
          finishedAt, durationSeconds, score.durationMinutes,
          score.participantCount, preparationSeconds, score.preparationMinutes, score.helperCount,
          score.corePoints, score.preparationDivisor, score.helperDivisor,
          points, positionPoints, score.durationPoints, roleplayPoints, roleplayLevel, event.id
        ]);
      if (!updated.changes) {
        await run('ROLLBACK');
        const current = await get('SELECT * FROM events WHERE id=?', [event.id]);
        return res.json({ success: true, eventId: current.event_uid, duplicate: true, pointsAwarded: current.points_awarded });
      }
      if (event.host_user_id) {
        await run('UPDATE users SET admin_points=admin_points+?, event_points=admin_points+?, last_event_at=?, updated_at=CURRENT_TIMESTAMP WHERE id=?',
          [points, points, finishedAt, event.host_user_id]);
        await run(`INSERT INTO point_transactions (user_id, event_id, amount, reason)
          VALUES (?, ?, ?, ?)`, [event.host_user_id, event.id, points,
            `Ивент «${event.name}»: коэф. времени ${score.durationPoints} × ${score.participantCount} чел. × (${roleplayLevel} ${roleplayPoints} + должность ${positionPoints}) ÷ подготовка ${score.preparationDivisor} ÷ помощники ${score.helperDivisor}`]);
        if (points > 0) {
          const hostAfter = await userById(event.host_user_id);
          await run(`INSERT INTO admin_point_transactions (user_id, amount, balance_after, reason, actor_id)
            VALUES (?, ?, ?, ?, NULL)`, [event.host_user_id, points, Number(hostAfter?.admin_points || 0),
              `Ивент «${event.name}»: ${score.durationPoints} × ${score.participantCount} × (${roleplayPoints} + ${positionPoints}) ÷ ${score.preparationDivisor} ÷ ${score.helperDivisor}`]);
        }
      }
      await run('COMMIT');
    } catch (error) {
      await run('ROLLBACK');
      throw error;
    }

    const host = event.host_user_id ? await userById(event.host_user_id) : null;
    if (event.host_user_id && points > 0) {
      await pushNotification(event.host_user_id, 'points_added', `Начислено ${points} Админ-баллов`,
        `Ивент «${event.name}»
Формула: коэф. времени ${score.durationPoints} × ${score.participantCount} чел. × (${roleplayLevel} ${roleplayPoints} + должность ${positionPoints}) ÷ подготовка ${score.preparationDivisor} ÷ помощники ${score.helperDivisor}
Начислено: ${points} Б
Текущий баланс: ${Number(host?.admin_points || 0)} Б`,
        null, { amount: points, balance: Number(host?.admin_points || 0), eventUid: event.event_uid, positionPoints, durationMinutes: score.durationMinutes, durationPoints: score.durationPoints, participantCount: score.participantCount, preparationMinutes: score.preparationMinutes, helperCount: score.helperCount, roleplayLevel, roleplayPoints });
    }
    await audit(event.host_user_id || null, 'event_completed', event.host_user_id || null, {
      eventUid: event.event_uid,
      durationSeconds,
      durationMinutes: score.durationMinutes,
      durationPoints: score.durationPoints,
      participantCount: score.participantCount,
      preparationSeconds,
      preparationMinutes: score.preparationMinutes,
      preparationDivisor: score.preparationDivisor,
      helperCount: score.helperCount,
      helperDivisor: score.helperDivisor,
      corePoints: score.corePoints,
      positionPoints,
      roleplayLevel,
      roleplayPoints,
      points,
      serverScope: event.server_scope
    });
    await notifyDiscordEventFinished({
      eventUid: event.event_uid,
      serverId: event.server_id,
      eventName: event.name,
      durationSeconds,
      durationMinutes: score.durationMinutes,
      durationPoints: score.durationPoints,
      participantCount: score.participantCount,
      preparationMinutes: score.preparationMinutes,
      preparationDivisor: score.preparationDivisor,
      helperCount: score.helperCount,
      helperDivisor: score.helperDivisor,
      corePoints: score.corePoints,
      points,
      positionPoints,
      roleplayLevel,
      roleplayPoints,
      serverScope: event.server_scope,
      totalPoints: host ? Number(host.admin_points || 0) : null,
      hostName: host?.nickname || event.host_steam_id,
      hostDiscordId: host?.discord_id || '',
      originalMessageId: event.discord_message_id || ''
    });

    res.json({
      success: true,
      eventId: event.event_uid,
      durationSeconds,
      serverScope: normalizeServerScope(event.server_scope || event.server_id),
      roleplayLevel,
      breakdown: {
        durationMinutes: score.durationMinutes,
        durationPoints: score.durationPoints,
        participantCount: score.participantCount,
        positionPoints,
        roleplayPoints,
        preparationMinutes: score.preparationMinutes,
        preparationDivisor: score.preparationDivisor,
        helperCount: score.helperCount,
        helperDivisor: score.helperDivisor,
        corePoints: score.corePoints
      },
      pointsAwarded: points,
      totalPoints: host ? Number(host.admin_points || 0) : null,
      hostLinked: Boolean(host)
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Не удалось завершить ивент.' });
  }
});

app.post('/api/game/events/cancel', gameLimiter, gameAuth, async (req, res) => {
  try {
    const eventUid = String(req.body.eventId || '').trim();
    const reason = String(req.body.reason || 'Ивент отменён').trim().slice(0, 300);
    const event = await get('SELECT * FROM events WHERE event_uid=?', [eventUid]);
    if (!event) return res.status(404).json({ error: 'Ивент не найден.' });
    if (event.status !== 'active') return res.json({ success: true, duplicate: true });
    await run(`UPDATE events SET status='cancelled', finished_at=?, duration_seconds=?, points_awarded=0,
      cancellation_reason=? WHERE id=?`, [new Date().toISOString(), Math.max(0, Math.floor((Date.now() - new Date(event.started_at).getTime()) / 1000)), reason, event.id]);
    await audit(event.host_user_id || null, 'event_cancelled', event.host_user_id || null, { eventUid, reason });
    await notifyDiscordEventCancelled({
      eventUid: event.event_uid,
      eventName: event.name,
      serverId: event.server_id,
      reason,
      originalMessageId: event.discord_message_id || ''
    });
    res.json({ success: true, pointsAwarded: 0 });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Не удалось отменить ивент.' });
  }
});

app.get('/api/game/events/active', gameLimiter, gameAuth, async (req, res) => {
  const serverId = String(req.query.serverId || '').trim();
  const events = serverId
    ? await all("SELECT * FROM events WHERE status='active' AND server_id=? ORDER BY id DESC", [serverId])
    : await all("SELECT * FROM events WHERE status='active' ORDER BY id DESC");
  res.json({ events });
});

app.get('/api/conversations', auth, requireApproved, async (req, res) => {
  const rows = await all(`
    SELECT c.id, c.type, c.title, c.created_at,
      (SELECT body FROM messages WHERE conversation_id=c.id ORDER BY id DESC LIMIT 1) AS last_message,
      (SELECT created_at FROM messages WHERE conversation_id=c.id ORDER BY id DESC LIMIT 1) AS last_message_at
    FROM conversations c
    JOIN conversation_members cm ON cm.conversation_id=c.id
    WHERE cm.user_id=?
    ORDER BY COALESCE(last_message_at, c.created_at) DESC
  `, [req.user.id]);
  for (const convo of rows) {
    convo.members = (await all(`SELECT u.id, u.nickname, u.avatar, u.access_level
      FROM users u JOIN conversation_members cm ON cm.user_id=u.id
      WHERE cm.conversation_id=? ORDER BY u.nickname`, [convo.id])).map(row => ({
      id: row.id, nickname: row.nickname, avatar: row.avatar || '', accessLevel: row.access_level
    }));
  }
  res.json({ conversations: rows });
});

app.post('/api/conversations', auth, requireApproved, async (req, res) => {
  try {
    const type = req.body.type === 'group' ? 'group' : 'direct';
    const memberIds = [...new Set((Array.isArray(req.body.memberIds) ? req.body.memberIds : []).map(Number))]
      .filter(id => Number.isInteger(id) && id > 0 && id !== req.user.id);
    const title = String(req.body.title || '').trim().slice(0, 60);
    if (type === 'direct' && memberIds.length !== 1) return res.status(400).json({ error: 'Для личного чата выберите одного сотрудника.' });
    if (type === 'group' && memberIds.length < 1) return res.status(400).json({ error: 'Добавьте хотя бы одного участника.' });
    if (type === 'group' && !title) return res.status(400).json({ error: 'Укажите название группы.' });

    if (type === 'direct') {
      const existing = await get(`
        SELECT c.id FROM conversations c
        WHERE c.type='direct'
          AND (SELECT COUNT(*) FROM conversation_members WHERE conversation_id=c.id)=2
          AND EXISTS (SELECT 1 FROM conversation_members WHERE conversation_id=c.id AND user_id=?)
          AND EXISTS (SELECT 1 FROM conversation_members WHERE conversation_id=c.id AND user_id=?)
      `, [req.user.id, memberIds[0]]);
      if (existing) return res.json({ id: existing.id });
    }

    const result = await run('INSERT INTO conversations (type, title, created_by) VALUES (?, ?, ?)', [type, title, req.user.id]);
    await run('INSERT INTO conversation_members (conversation_id, user_id) VALUES (?, ?)', [result.id, req.user.id]);
    for (const memberId of memberIds) {
      const user = await userById(memberId);
      if (user) await run('INSERT OR IGNORE INTO conversation_members (conversation_id, user_id) VALUES (?, ?)', [result.id, memberId]);
    }
    res.status(201).json({ id: result.id });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Не удалось создать чат.' });
  }
});

app.get('/api/conversations/:id/messages', auth, requireApproved, async (req, res) => {
  const conversationId = Number(req.params.id);
  const member = await get('SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=?', [conversationId, req.user.id]);
  if (!member) return res.status(403).json({ error: 'Нет доступа к чату.' });
  const messages = await all(`
    SELECT m.id, m.body, m.created_at, u.id AS sender_id, u.nickname, u.avatar
    FROM messages m JOIN users u ON u.id=m.sender_id
    WHERE m.conversation_id=? ORDER BY m.id ASC LIMIT 500
  `, [conversationId]);
  res.json({ messages });
});

app.get('/api/audit', auth, requireRoles('admin'), async (_req, res) => {
  const logs = await all(`
    SELECT a.id, a.action, a.details, a.created_at,
      actor.nickname AS actor_name, target.nickname AS target_name
    FROM audit_log a
    LEFT JOIN users actor ON actor.id=a.actor_id
    LEFT JOIN users target ON target.id=a.target_user_id
    ORDER BY a.id DESC LIMIT 200
  `);
  res.json({ logs });
});

let discordClient = null;

function pluralizeRu(value, one, few, many) {
  const number = Math.abs(Number(value) || 0);
  const mod100 = number % 100;
  const mod10 = number % 10;
  if (mod100 >= 11 && mod100 <= 19) return many;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

function pointsLabel(value) {
  return `${value} ${pluralizeRu(value, 'балл', 'балла', 'баллов')}`;
}

function durationLabel(seconds) {
  const totalMinutes = Math.max(0, Math.floor((Number(seconds) || 0) / 60));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (!hours) return `${minutes} мин.`;
  return minutes ? `${hours} ч. ${minutes} мин.` : `${hours} ч.`;
}

function portalUrl(pathname = '/') {
  const base = String(process.env.APP_BASE_URL || '').trim().replace(/\/$/, '');
  return base ? `${base}${pathname.startsWith('/') ? pathname : `/${pathname}`}` : '';
}

async function startDiscordBot() {
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) {
    console.log('Discord-бот отключён: DISCORD_BOT_TOKEN не задан.');
    return;
  }

  try {
    const {
      Client,
      GatewayIntentBits,
      REST,
      Routes,
      SlashCommandBuilder,
      EmbedBuilder,
      ActivityType
    } = require('discord.js');

    discordClient = new Client({ intents: [GatewayIntentBits.Guilds] });
    discordClient.portalEmbedBuilder = EmbedBuilder;

    discordClient.once('ready', async () => {
      try {
        console.log(`Discord-бот подключён: ${discordClient.user.tag}`);
        discordClient.user.setActivity('ивенты SCP:SL', { type: ActivityType.Watching });

        const commands = [
        new SlashCommandBuilder().setName('profile').setDescription('Показать моё досье администратора'),
        new SlashCommandBuilder().setName('warnings').setDescription('Показать мои активные предупреждения'),
        new SlashCommandBuilder().setName('events').setDescription('Показать последние завершённые ивенты'),
        new SlashCommandBuilder().setName('event-top').setDescription('Показать рейтинг организаторов ивентов'),
        new SlashCommandBuilder().setName('event-active').setDescription('Показать активные ивенты'),
        new SlashCommandBuilder().setName('link').setDescription('Открыть портал для привязки Discord и Steam')
      ].map(command => command.toJSON());

      const applicationId = process.env.DISCORD_CLIENT_ID || discordClient.user.id;
      const rest = new REST({ version: '10' }).setToken(token);
      if (process.env.DISCORD_GUILD_ID) {
        await rest.put(
          Routes.applicationGuildCommands(applicationId, process.env.DISCORD_GUILD_ID),
          { body: commands }
        );
        console.log(`Discord-команды зарегистрированы для сервера ${process.env.DISCORD_GUILD_ID}.`);
      } else {
        await rest.put(Routes.applicationCommands(applicationId), { body: commands });
        console.log('Discord-команды зарегистрированы глобально.');
      }

        const eventChannel = await discordChannel(process.env.DISCORD_EVENT_CHANNEL_ID);
        if (process.env.DISCORD_EVENT_CHANNEL_ID && !eventChannel) {
          console.warn('Discord: канал ивентов недоступен. Проверьте DISCORD_EVENT_CHANNEL_ID и права бота.');
        }
      } catch (error) {
        console.error('Discord ready/setup:', error);
      }
    });

    discordClient.on('interactionCreate', async interaction => {
      if (!interaction.isChatInputCommand()) return;
      if (process.env.DISCORD_GUILD_ID && interaction.guildId !== process.env.DISCORD_GUILD_ID) {
        return interaction.reply({ content: 'Эта команда доступна только на привязанном сервере.', ephemeral: true });
      }

      try {
        const EmbedBuilder = discordClient.portalEmbedBuilder;

        if (interaction.commandName === 'link') {
          const url = portalUrl('/#profile');
          return interaction.reply({
            content: url
              ? `Открой личный кабинет и нажми **«Привязать Discord»**: ${url}`
              : 'Адрес портала пока не настроен. Укажите APP_BASE_URL в Railway.',
            ephemeral: true
          });
        }

        if (interaction.commandName === 'event-top') {
          const top = await all(`
            SELECT u.nickname, u.admin_points AS event_points,
              (SELECT COUNT(*) FROM events e WHERE e.host_user_id=u.id AND e.status='completed') AS event_count
            FROM users u
            WHERE u.approved=1 AND u.status<>'Деактивирован'
            ORDER BY u.admin_points DESC, event_count DESC, u.nickname COLLATE NOCASE
            LIMIT 10
          `);
          const description = top.length
            ? top.map((user, index) => `${index + 1}. **${user.nickname}** — ${pointsLabel(user.event_points)} · ${user.event_count} ив.`).join('\n')
            : 'Рейтинг пока пуст.';
          const embed = new EmbedBuilder()
            .setTitle('РЕЙТИНГ ОРГАНИЗАТОРОВ')
            .setDescription(description)
            .setTimestamp();
          return interaction.reply({ embeds: [embed] });
        }

        if (interaction.commandName === 'events') {
          const events = await all(`
            SELECT e.name, e.duration_seconds, e.points_awarded, e.finished_at, u.nickname
            FROM events e
            LEFT JOIN users u ON u.id=e.host_user_id
            WHERE e.status='completed'
            ORDER BY e.id DESC
            LIMIT 10
          `);
          const description = events.length
            ? events.map(event => `• **${event.name}** — ${event.nickname || 'Неизвестно'} · ${durationLabel(event.duration_seconds)} · +${event.points_awarded}`).join('\n')
            : 'Завершённых ивентов пока нет.';
          const embed = new EmbedBuilder()
            .setTitle('ПОСЛЕДНИЕ ИВЕНТЫ')
            .setDescription(description)
            .setTimestamp();
          return interaction.reply({ embeds: [embed] });
        }

        if (interaction.commandName === 'event-active') {
          const events = await all(`
            SELECT e.name, e.server_id, e.started_at, u.nickname
            FROM events e
            LEFT JOIN users u ON u.id=e.host_user_id
            WHERE e.status='active'
            ORDER BY e.id DESC
            LIMIT 10
          `);
          const description = events.length
            ? events.map(event => {
                const started = Math.floor(new Date(event.started_at).getTime() / 1000);
                return `• **${event.name}** — ${event.nickname || 'Неизвестно'} · ${event.server_id} · <t:${started}:R>`;
              }).join('\n')
            : 'Сейчас активных ивентов нет.';
          const embed = new EmbedBuilder()
            .setTitle('АКТИВНЫЕ ИВЕНТЫ')
            .setDescription(description)
            .setTimestamp();
          return interaction.reply({ embeds: [embed] });
        }

        const user = await userByDiscordId(interaction.user.id);
        if (!user) {
          const url = portalUrl('/#profile');
          return interaction.reply({
            content: url
              ? `Discord не привязан к аккаунту портала. Выполни привязку здесь: ${url}`
              : 'Discord не привязан к аккаунту портала.',
            ephemeral: true
          });
        }

        if (interaction.commandName === 'profile') {
          const embed = new EmbedBuilder()
            .setTitle(`КАДРОВОЕ ДОСЬЕ · ${user.nickname}`)
            .addFields(
              { name: 'Должность', value: user.position || 'Не указана', inline: true },
              { name: 'Уровень допуска', value: String(user.access_level), inline: true },
              { name: 'Админ-баллы', value: pointsLabel(user.admin_points), inline: true },
              { name: 'Проведено ивентов', value: String(user.event_count), inline: true },
              { name: 'Общее время', value: durationLabel(user.total_event_seconds), inline: true },
              { name: 'Предупреждения', value: `Устные: ${user.verbal_warnings}/3\nСтрогие: ${user.strict_reprimands}/3`, inline: true }
            )
            .setTimestamp();
          if (user.discord_avatar) embed.setThumbnail(user.discord_avatar);
          return interaction.reply({ embeds: [embed], ephemeral: true });
        }

        if (interaction.commandName === 'warnings') {
          const items = await all(`
            SELECT d.type, d.reason, d.comment, d.issued_at, issuer.nickname AS issuer_name
            FROM disciplinary_actions d
            LEFT JOIN users issuer ON issuer.id=d.issued_by
            WHERE d.user_id=? AND d.status='active'
            ORDER BY d.id DESC
          `, [user.id]);
          const description = items.length
            ? items.map(item => {
                const type = item.type === 'strict' ? 'Строгое предупреждение' : 'Устное предупреждение';
                const issuer = item.issuer_name ? ` · выдал ${item.issuer_name}` : '';
                return `• **${type}** — ${item.reason || 'Причина не указана'}${issuer}`;
              }).join('\n')
            : 'Активных предупреждений нет.';
          const embed = new EmbedBuilder()
            .setTitle('МОИ ВЗЫСКАНИЯ')
            .setDescription(description)
            .setTimestamp();
          return interaction.reply({ embeds: [embed], ephemeral: true });
        }
      } catch (error) {
        console.error('Discord command:', error);
        if (interaction.deferred || interaction.replied) {
          await interaction.followUp({ content: 'Ошибка выполнения команды.', ephemeral: true }).catch(() => {});
        } else {
          await interaction.reply({ content: 'Ошибка выполнения команды.', ephemeral: true }).catch(() => {});
        }
      }
    });

    discordClient.on('error', error => console.error('Discord client:', error));
    await discordClient.login(token);
  } catch (error) {
    console.error('Не удалось запустить Discord-бота:', error);
    discordClient = null;
  }
}

async function discordChannel(channelId) {
  if (!discordClient?.isReady() || !channelId) return null;
  try {
    const channel = await discordClient.channels.fetch(channelId);
    return channel?.isTextBased() ? channel : null;
  } catch (error) {
    console.error('Discord channel:', error);
    return null;
  }
}

async function sendDiscordEventMessage(payload) {
  const channel = await discordChannel(process.env.DISCORD_EVENT_CHANNEL_ID);
  if (!channel) return null;
  try {
    return await channel.send(payload);
  } catch (error) {
    console.error('Discord event message:', error);
    return null;
  }
}

async function editDiscordEventMessage(messageId, payload) {
  if (!messageId) return null;
  const channel = await discordChannel(process.env.DISCORD_EVENT_CHANNEL_ID);
  if (!channel?.messages) return null;
  try {
    const message = await channel.messages.fetch(messageId);
    return await message.edit(payload);
  } catch (error) {
    console.warn(`Discord: не удалось обновить сообщение ${messageId}, будет отправлено новое.`, error.message);
    return null;
  }
}

async function sendDiscordAudit(text) {
  const channel = await discordChannel(process.env.DISCORD_LOG_CHANNEL_ID);
  if (!channel) return;
  await channel.send({ content: text, allowedMentions: { parse: [] } }).catch(error => {
    console.error('Discord audit channel:', error);
  });
}

function eventHostLabel(data) {
  return data.hostDiscordId ? `<@${data.hostDiscordId}>` : (data.hostName || 'Не определён');
}

async function notifyDiscordEventStarted(data) {
  if (!discordClient?.isReady()) return '';
  const EmbedBuilder = discordClient.portalEmbedBuilder;
  const startedTs = Math.floor(new Date(data.startedAt).getTime() / 1000);

  const embed = new EmbedBuilder()
    .setColor(0x5865F2)
    .setTitle('🎮 НАЧИНАЕТСЯ ИВЕНТ!')
    .setDescription(`## ${data.eventName || 'Без названия'}
Заходите на сервер и присоединяйтесь — **мы вас ждём!**`)
    .addFields(
      { name: '👑 Проводящий', value: eventHostLabel(data), inline: true },
      { name: '🖥 Сервер', value: serverScopeLabel(data.serverScope || data.serverId), inline: true },
      { name: '⏱ Уже идёт', value: `<t:${startedTs}:R>`, inline: true },
      { name: '🕒 Начало', value: `<t:${startedTs}:F>`, inline: false }
    )
    .setFooter({ text: 'SCP:SL • Серверные ивенты' })
    .setTimestamp(new Date(data.startedAt));

  const message = await sendDiscordEventMessage({
    embeds: [embed],
    allowedMentions: data.hostDiscordId ? { users: [data.hostDiscordId] } : { parse: [] }
  });

  if (message) {
    await sendDiscordAudit(`Ивент **${data.eventName}** начался на сервере **${serverScopeLabel(data.serverScope || data.serverId)}** (${data.serverId}).`);
  }

  return message?.id || '';
}

async function notifyDiscordEventFinished(data) {
  if (!discordClient?.isReady()) return;
  const EmbedBuilder = discordClient.portalEmbedBuilder;

  const embed = new EmbedBuilder()
    .setColor(0x57F287)
    .setTitle('✅ ИВЕНТ ЗАВЕРШЁН')
    .setDescription(`## ${data.eventName || 'Без названия'}
Спасибо всем, кто принял участие!`)
    .addFields(
      { name: '👑 Проводящий', value: eventHostLabel(data), inline: true },
      { name: '🖥 Сервер', value: serverScopeLabel(data.serverScope || data.serverId), inline: true },
      { name: '⏱ Активное время', value: durationLabel(data.durationSeconds), inline: true },
      { name: '👥 Участники', value: String(data.participantCount || 1), inline: true },
      { name: '🎭 Отыгровка', value: `${data.roleplayLevel || 'NRP'} (${data.roleplayPoints || 0})`, inline: true },
      { name: '🤝 Помощники', value: String(data.helperCount || 0), inline: true },
      { name: '🛠 Подготовка', value: `${data.preparationMinutes || 0} мин`, inline: true },
      { name: '🏅 Начислено', value: `${data.points} Б`, inline: true },
      { name: '📊 Расчёт', value: `${data.durationPoints || 0} × ${data.participantCount || 1} × (${data.roleplayPoints || 0} + ${data.positionPoints || 0}) ÷ ${Math.max(1, Number(data.preparationMinutes || 0))} ÷ ${Math.max(1, Number(data.helperCount || 0))}`, inline: false }
    )
    .setFooter({ text: 'SCP:SL • Серверные ивенты' })
    .setTimestamp();

  const payload = {
    embeds: [embed],
    allowedMentions: data.hostDiscordId ? { users: [data.hostDiscordId] } : { parse: [] }
  };

  const edited = await editDiscordEventMessage(data.originalMessageId, payload);
  if (!edited) await sendDiscordEventMessage(payload);

  await sendDiscordAudit(`Ивент **${data.eventName}** завершён. Продолжительность: ${durationLabel(data.durationSeconds)}.`);
}

async function notifyDiscordEventCancelled(data) {
  if (!discordClient?.isReady()) return;
  const EmbedBuilder = discordClient.portalEmbedBuilder;
  const embed = new EmbedBuilder()
    .setTitle('❌ ИВЕНТ ОТМЕНЁН')
    .setDescription(`## ${data.eventName || 'Без названия'}
Ивент был отменён.`)
    .addFields(
      { name: 'Причина', value: data.reason || 'Не указана', inline: false }
    )
    .setColor(0xED4245)
    .setFooter({ text: 'SCP:SL • Серверные ивенты' })
    .setTimestamp();

  const payload = { embeds: [embed], allowedMentions: { parse: [] } };
  const edited = await editDiscordEventMessage(data.originalMessageId, payload);
  if (!edited) await sendDiscordEventMessage(payload);
  await sendDiscordAudit(`Ивент **${data.eventName}** отменён. Причина: ${data.reason || 'не указана'}.`);
}

io.use(async (socket, next) => {
  try {
    const cookie = socket.handshake.headers.cookie || '';
    const token = cookie.split(';').map(value => value.trim()).find(value => value.startsWith('session='))?.slice(8);
    if (!token) return next(new Error('unauthorized'));
    const payload = jwt.verify(decodeURIComponent(token), JWT_SECRET);
    const user = await userById(payload.id);
    if (!user) return next(new Error('unauthorized'));
    socket.user = user;
    next();
  } catch {
    next(new Error('unauthorized'));
  }
});

io.on('connection', async socket => {
  socket.join(`user:${socket.user.id}`);
  const memberships = await all('SELECT conversation_id FROM conversation_members WHERE user_id=?', [socket.user.id]);
  memberships.forEach(({ conversation_id: conversationId }) => socket.join(`conversation:${conversationId}`));

  socket.on('join_conversation', async conversationId => {
    const member = await get('SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=?', [Number(conversationId), socket.user.id]);
    if (member) socket.join(`conversation:${Number(conversationId)}`);
  });

  socket.on('send_message', async (payload, callback = () => {}) => {
    try {
      const conversationId = Number(payload?.conversationId);
      const body = String(payload?.body || '').trim().slice(0, 2000);
      if (!conversationId || !body) return callback({ error: 'Пустое сообщение.' });
      const member = await get('SELECT 1 FROM conversation_members WHERE conversation_id=? AND user_id=?', [conversationId, socket.user.id]);
      if (!member) return callback({ error: 'Нет доступа к чату.' });
      const result = await run('INSERT INTO messages (conversation_id, sender_id, body) VALUES (?, ?, ?)', [conversationId, socket.user.id, body]);
      const message = await get(`SELECT m.id, m.body, m.created_at, u.id AS sender_id, u.nickname, u.avatar
        FROM messages m JOIN users u ON u.id=m.sender_id WHERE m.id=?`, [result.id]);
      io.to(`conversation:${conversationId}`).emit('new_message', { conversationId, message });
      callback({ ok: true });
    } catch (error) {
      console.error(error);
      callback({ error: 'Не удалось отправить сообщение.' });
    }
  });
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ error: 'Внутренняя ошибка сервера.' });
});

app.get('*', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

initDb().then(() => {
  server.listen(PORT, () => console.log(`Портал запущен: http://localhost:${PORT}`));
  startDiscordBot();
}).catch(error => {
  console.error('Ошибка инициализации:', error);
  process.exit(1);
});

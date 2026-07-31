const state = {
  config: null,
  me: null,
  dashboard: null,
  users: [],
  positions: [],
  events: [],
  ranking: [],
  shop: null,
  conversations: [],
  activeConversationId: null,
  socket: null,
  reports: [],
  pointsHistory: [],
  notifications: [],
  unreadNotifications: 0,
  notificationPoller: null,
  criticalNotificationQueue: [],
  criticalNotificationActiveId: null,
  criticalNotificationKnownIds: new Set(),
  staffServerScope: 'OnlyEvents'
};

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];

function escapeHtml(value = '') {
  return String(value).replace(/[&<>'"]/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#039;', '"': '&quot;'
  })[character]);
}

function roleName(role) {
  return ({ admin: 'Администратор', curator: 'Куратор', member: 'Участник' })[role] || role;
}

function normalizeServerScopeClient(value) {
  const normalized = String(value || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (normalized.includes('classic') || normalized === 'классик') return 'Classic';
  if (normalized.includes('universal') || normalized.includes('универс') || normalized === 'both') return 'OnlyEvents';
  return 'OnlyEvents';
}

function userServerScope(user) {
  return normalizeServerScopeClient(user?.serverScope || user?.department);
}

function serverLabel(value) {
  return ({ OnlyEvents: 'OnlyEvents', Classic: 'Classic' })[normalizeServerScopeClient(value)] || 'OnlyEvents';
}

function serverScopeContainsClient(managerScope, targetScope) {
  return normalizeServerScopeClient(managerScope) === normalizeServerScopeClient(targetScope);
}

function canManagePositions() {
  return state.me && state.me.role === 'admin';
}

function renderPositionOptions(selectedId = null) {
  const select = $('#user-form').elements.positionId;
  const selected = Number(selectedId || 0);
  select.innerHTML = `<option value="">Не назначена</option>${state.positions.map(position =>
    `<option value="${position.id}" ${Number(position.id) === selected ? 'selected' : ''}>${escapeHtml(position.name)}</option>`
  ).join('')}`;
}

function configureRoleSelect() {
  const select = $('#user-form').elements.role;
  select.disabled = state.me.role !== 'admin';
}

function statusName(status) {
  return ({ active: 'Проводится', completed: 'Завершён', cancelled: 'Отменён', forced: 'Завершён принудительно' })[status] || status;
}

function isDeactivatedUser(user) {
  return String(user?.status || '').trim().toLowerCase() === 'деактивирован';
}

function formatDate(value, includeTime = true) {
  if (!value) return '—';
  const date = new Date(String(value).includes('T') ? value : `${value.replace(' ', 'T')}Z`);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('ru-RU', includeTime
    ? { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function formatPoints(value = 0) {
  const number = Number(value) || 0;
  return Number.isInteger(number) ? String(number) : number.toFixed(1).replace('.', ',');
}

function formatDuration(seconds = 0) {
  const total = Math.max(0, Number(seconds) || 0);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (hours) return `${hours} ч ${minutes} мин`;
  return `${Math.floor(total / 60)} мин`;
}

function initials(user) {
  return escapeHtml((user.nickname || user.login || '?').slice(0, 2).toUpperCase());
}

function avatarHtml(user, className = 'avatar') {
  return user.avatar
    ? `<img class="${className}" src="${escapeHtml(user.avatar)}" alt="">`
    : `<div class="${className}">${initials(user)}</div>`;
}

async function api(url, options = {}) {
  const request = { credentials: 'same-origin', ...options };
  if (!(options.body instanceof FormData)) {
    request.headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  }
  const response = await fetch(url, request);
  let data = {};
  try { data = await response.json(); } catch {}
  if (!response.ok) throw new Error(data.error || 'Ошибка запроса');
  return data;
}

function toast(message) {
  const node = $('#toast');
  node.textContent = message;
  node.classList.add('show');
  clearTimeout(node.hideTimer);
  node.hideTimer = setTimeout(() => node.classList.remove('show'), 2800);
}

const CRITICAL_NOTIFICATION_TYPES = new Set(['promotion_success', 'promotion_rejected', 'shop_issued']);

function criticalNotificationPresentation(type) {
  if (type === 'promotion_success') {
    return { kind: 'success', code: 'КАДРОВОЕ РЕШЕНИЕ', kicker: 'РАПОРТ РАССМОТРЕН', heading: 'Рапорт принят', symbol: '✓', button: 'Принято' };
  }
  if (type === 'promotion_rejected') {
    return { kind: 'rejected', code: 'КАДРОВОЕ РЕШЕНИЕ', kicker: 'РАПОРТ РАССМОТРЕН', heading: 'Рапорт отклонён', symbol: '×', button: 'Понятно' };
  }
  return { kind: 'shop', code: 'МАГАЗИН НАГРАД', kicker: 'ЗАКАЗ ВЫПОЛНЕН', heading: 'Товар выдан', symbol: '✓', button: 'Получено' };
}

function enqueueCriticalNotifications(notifications = []) {
  for (const notification of notifications) {
    const id = Number(notification?.id || 0);
    if (!id || notification.is_read || !CRITICAL_NOTIFICATION_TYPES.has(notification.type) || state.criticalNotificationKnownIds.has(id)) continue;
    state.criticalNotificationKnownIds.add(id);
    state.criticalNotificationQueue.push(notification);
  }
  showNextCriticalNotification();
}

function showNextCriticalNotification() {
  if (state.criticalNotificationActiveId || !state.criticalNotificationQueue.length) return;
  const notification = state.criticalNotificationQueue.shift();
  const presentation = criticalNotificationPresentation(notification.type);
  const overlay = $('#critical-notification-overlay');
  const card = $('#critical-notification-card');
  state.criticalNotificationActiveId = Number(notification.id);
  overlay.dataset.notificationId = String(notification.id);
  card.className = `critical-notification-card ${presentation.kind}`;
  $('#critical-notification-code').textContent = presentation.code;
  $('#critical-notification-kicker').textContent = presentation.kicker;
  $('#critical-notification-heading').textContent = presentation.heading;
  $('#critical-notification-symbol').textContent = presentation.symbol;
  $('#critical-notification-title').textContent = notification.title || presentation.heading;
  $('#critical-notification-message').textContent = notification.message || '';
  $('#critical-notification-date').textContent = formatDate(notification.created_at);
  $('#critical-notification-confirm').textContent = presentation.button;
  overlay.classList.remove('hidden');
  overlay.setAttribute('aria-hidden', 'false');
  document.body.classList.add('critical-notification-open');
  requestAnimationFrame(() => overlay.classList.add('show'));
  setTimeout(() => $('#critical-notification-confirm')?.focus(), 80);
}

async function closeCriticalNotification() {
  const overlay = $('#critical-notification-overlay');
  const notificationId = Number(state.criticalNotificationActiveId || overlay.dataset.notificationId || 0);
  if (!notificationId) return;
  overlay.classList.remove('show');
  overlay.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('critical-notification-open');
  state.criticalNotificationActiveId = null;
  setTimeout(() => {
    overlay.classList.add('hidden');
    showNextCriticalNotification();
  }, 220);
  await markNotificationRead(notificationId);
}


function notificationTypeLabel(type) {
  return ({
    promotion_success: 'ПОВЫШЕНИЕ', promotion_rejected: 'РАПОРТ ОТКЛОНЁН',
    points_added: 'БАЛЛЫ НАЧИСЛЕНЫ', points_removed: 'БАЛЛЫ СПИСАНЫ',
    warning: 'ПРЕДУПРЕЖДЕНИЕ', warning_removed: 'ПРЕДУПРЕЖДЕНИЕ СНЯТО',
    role_changed: 'ДОСЬЕ ИЗМЕНЕНО', shop_purchase: 'НОВАЯ ПОКУПКА', shop_issued: 'ПОКУПКА ВЫДАНА', system: 'СИСТЕМНОЕ СООБЩЕНИЕ'
  })[type] || 'СЛУЖЕБНОЕ СООБЩЕНИЕ';
}

function notificationHtml(notification, compact = false) {
  const message = escapeHtml(notification.message || '').replace(/\n/g, '<br>');
  return `<button class="notification-item ${notification.is_read ? '' : 'unread'} ${escapeHtml(notification.type || 'system')} ${compact ? 'compact' : ''}" data-notification-id="${notification.id}" type="button">
    <span class="notification-item-mark"></span>
    <span class="notification-item-body">
      <small>${notificationTypeLabel(notification.type)}</small>
      <b>${escapeHtml(notification.title)}</b>
      <span>${message}</span>
      <time>${formatDate(notification.created_at)}${notification.actor_name ? ` · ${escapeHtml(notification.actor_name)}` : ''}</time>
    </span>
  </button>`;
}

function bindNotificationItems(container) {
  container?.querySelectorAll('[data-notification-id]').forEach(item => item.addEventListener('click', async () => {
    await markNotificationRead(Number(item.dataset.notificationId));
  }));
}

function renderNotifications() {
  const count = Math.max(0, Number(state.unreadNotifications || 0));
  const badge = $('#notification-count');
  badge.textContent = count > 99 ? '99+' : String(count);
  badge.classList.toggle('hidden', count === 0);
  $('#notifications-summary').textContent = count ? `${count} непрочитанных` : 'Нет непрочитанных';
  $('#mark-all-notifications-btn').disabled = count === 0;
  const list = $('#notifications-list');
  list.innerHTML = state.notifications.length
    ? state.notifications.map(item => notificationHtml(item)).join('')
    : '<div class="notification-empty"><b>Новых сообщений нет</b><span>Кадровые решения и изменения баллов появятся здесь.</span></div>';
  bindNotificationItems(list);

  const profileList = $('#profile-notifications');
  if (profileList) {
    profileList.innerHTML = state.notifications.length
      ? state.notifications.slice(0, 5).map(item => notificationHtml(item, true)).join('')
      : '<div class="notification-empty compact"><b>Событий пока нет</b><span>История уведомлений начнёт заполняться после кадровых действий.</span></div>';
    bindNotificationItems(profileList);
  }
}

async function loadNotifications() {
  try {
    const data = await api('/api/notifications?limit=50');
    state.notifications = data.notifications || [];
    state.unreadNotifications = Number(data.unreadCount || 0);
    renderNotifications();
    enqueueCriticalNotifications(state.notifications);
  } catch (error) {
    const list = $('#notifications-list');
    if (list) list.innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  }
}

async function markNotificationRead(id) {
  const notification = state.notifications.find(item => Number(item.id) === Number(id));
  if (!notification || notification.is_read) return;
  try {
    const data = await api(`/api/notifications/${id}/read`, { method: 'PATCH' });
    notification.is_read = 1;
    state.unreadNotifications = Number(data.unreadCount || 0);
    renderNotifications();
  } catch (error) { toast(error.message); }
}

async function markAllNotificationsRead() {
  try {
    await api('/api/notifications/read-all', { method: 'POST' });
    state.notifications.forEach(item => { item.is_read = 1; });
    state.unreadNotifications = 0;
    renderNotifications();
  } catch (error) { toast(error.message); }
}

function setNotificationsOpen(open) {
  const panel = $('#notifications-panel');
  panel.classList.toggle('hidden', !open);
  $('#notifications-btn').setAttribute('aria-expanded', String(open));
  if (open) loadNotifications();
}

function isManager() {
  return state.me && ['admin', 'curator'].includes(state.me.role);
}

function canManage(user) {
  if (!state.me) return false;
  if (state.me.role === 'admin') return true;
  if (state.me.role === 'curator') {
    return user.role === 'member'
      && user.accessLevel < state.me.accessLevel
      && serverScopeContainsClient(userServerScope(state.me), userServerScope(user));
  }
  return false;
}

function setView(name, updateHash = true) {
  const available = $(`#view-${name}`) && !($(`[data-view="${name}"]`)?.classList.contains('hidden'));
  const target = available ? name : 'profile';
  $$('.view').forEach(view => view.classList.toggle('active', view.id === `view-${target}`));
  $$('.nav-item').forEach(item => item.classList.toggle('active', item.dataset.view === target));
  $('#main-nav').classList.remove('open');
  $('#strip-document').textContent = ({
    profile: 'ADM/PERSONAL/01', events: 'ADM/EVENTS/02', ranking: 'ADM/RANKING/03',
    staff: 'ADM/STAFF/04', shop: 'ADM/SHOP/05', chat: 'ADM/COMMS/06', reports: 'ADM/REPORTS/07', audit: 'ADM/AUDIT/08'
  })[target] || 'ADM/PERSONAL/01';
  if (updateHash) history.replaceState(null, '', `#${target}`);
  if (target === 'events') loadEvents();
  if (target === 'ranking') loadRanking();
  if (target === 'staff') loadUsers();
  if (target === 'shop') loadShop();
  if (target === 'chat') loadConversations();
  if (target === 'reports') loadReports();
  if (target === 'audit') loadAudit();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function applyPermissions() {
  const admin = state.me.role === 'admin';
  $$('.admin-only').forEach(element => element.classList.toggle('hidden', !admin));
  ['events', 'ranking', 'staff', 'shop', 'chat'].forEach(view => {
    document.querySelectorAll(`[data-view="${view}"]`).forEach(element => element.classList.toggle('hidden', !state.me.approved));
  });
}

function renderCurrentUser() {
  $('#current-user-mini').innerHTML = `${avatarHtml(state.me)}<div><b>${escapeHtml(state.me.nickname)}</b><span>${escapeHtml(state.me.position || roleName(state.me.role))} · L${state.me.accessLevel}</span></div>`;
  $('#strip-level').textContent = state.me.accessLevel;
  $('#strip-status').textContent = state.me.approved ? String(state.me.status || 'Активен').toUpperCase() : 'ОЖИДАЕТ ПОДТВЕРЖДЕНИЯ';
  $('#pending-banner').classList.toggle('hidden', state.me.approved);
}

function renderProfile() {
  const { user, events, discipline } = state.dashboard;
  state.me = user;
  renderCurrentUser();

  $('#profile-avatar').innerHTML = user.avatar
    ? `<img src="${escapeHtml(user.avatar)}" alt="">`
    : initials(user);
  $('#profile-record-id').textContent = `ADM-${String(user.id).padStart(4, '0')}`;
  $('#profile-name').textContent = user.nickname;
  $('#profile-position').textContent = user.position || 'Должность не назначена';
  $('#profile-level').textContent = `ДОПУСК ${user.accessLevel}`;
  $('#profile-status').textContent = user.approved ? String(user.status || 'Активен').toUpperCase() : 'ОЖИДАЕТ ПОДТВЕРЖДЕНИЯ';
  $('#profile-status').classList.toggle('pending', !user.approved);

  const metrics = [
    ['Админ-баллы', formatPoints(user.adminPoints), 'ADM'],
    ['Ивенты', user.eventCount, 'EVT'],
    ['Устные предупреждения', `${user.verbalWarnings}/3`, 'VRB'],
    ['Строгие предупреждения', `${user.strictReprimands}/3`, 'STR'],
    ['Время ивентов', formatDuration(user.totalEventSeconds), 'TIME']
  ];
  $('#profile-stats').innerHTML = metrics.map(([label, value, code]) => `
    <div class="metric-card" data-code="${code}"><span>${label}</span><strong>${escapeHtml(value)}</strong></div>
  `).join('');

  renderPromotion(state.dashboard.promotion);

  const serviceRows = [
    ['Должность', user.position || 'Не назначена'],
    ['Системная роль', roleName(user.role)],
    ['Сервер', serverLabel(userServerScope(user))],
    ['Админ-баллы', `${formatPoints(user.adminPoints)} Б`],
    ['Уровень допуска', `Уровень ${user.accessLevel}`],
    ['Статус', user.approved ? user.status : 'Ожидает подтверждения'],
    ['Дата регистрации', formatDate(user.createdAt, false)],
    ['Последний ивент', user.lastEventAt ? formatDate(user.lastEventAt) : 'Не проводился'],
    ['Общее время ивентов', formatDuration(user.totalEventSeconds)]
  ];
  $('#service-data').innerHTML = serviceRows.map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join('');

  $('#integration-cards').innerHTML = `
    <div class="integration-card">
      <div class="integration-icon discord">DS</div>
      <div><strong>Discord</strong><small>${user.discordLinked ? escapeHtml(user.discordUsername || user.discordId) : 'Аккаунт не привязан'}</small></div>
      <div class="integration-actions">
        ${user.discordLinked
          ? `<button data-unlink="discord" type="button">Отвязать</button>`
          : `<a href="/api/integrations/discord/start">Привязать</a>`}
      </div>
    </div>
    <div class="integration-card">
      <div class="integration-icon steam">ST</div>
      <div><strong>Steam</strong><small>${user.steamLinked ? escapeHtml(user.steamUsername || user.steamId) : 'Аккаунт не привязан'}</small></div>
      <div class="integration-actions">
        ${user.steamLinked
          ? `<button data-unlink="steam" type="button">Отвязать</button>`
          : `<a href="/api/integrations/steam/start">Привязать</a>`}
      </div>
    </div>
  `;
  $$('[data-unlink]').forEach(button => button.addEventListener('click', () => unlinkIntegration(button.dataset.unlink)));

  renderDisciplineTable($('#my-discipline'), discipline, false);
  $('#my-event-total').textContent = `${user.eventCount} ${pluralEvent(user.eventCount)}`.toUpperCase();
  renderEventsTable($('#my-events'), events, { personal: true });
}

function renderPromotion(info) {
  const card = $('#promotion-card');
  if (!info) return;
  const button = $('#promotion-request-btn');
  const justification = $('#promotion-justification');
  $('#promotion-target').textContent = 'ЗАЯВКА БЕЗ УСЛОВИЙ';
  if (info.complete) {
    $('#promotion-title').textContent = 'Карьерная ступень завершена';
    $('#promotion-description').textContent = 'Для текущей должности следующая ступень не настроена.';
    $('#promotion-remaining').textContent = 'Дальнейшее назначение выполняется руководством.';
    button.disabled = true;
    justification.disabled = true;
    button.textContent = 'Повышение недоступно';
    card.classList.remove('eligible', 'pending');
    return;
  }
  $('#promotion-title').textContent = `Следующая должность: ${info.nextPosition}`;
  card.classList.toggle('eligible', Boolean(info.eligible));
  card.classList.toggle('pending', Boolean(info.pending));
  if (info.pending) {
    $('#promotion-description').textContent = `Заявка на должность «${info.pending.to_position || info.nextPosition}» зарегистрирована.`;
    $('#promotion-remaining').textContent = `На рассмотрении с ${formatDate(info.pending.created_at, false)}`;
    button.disabled = true;
    justification.disabled = true;
    button.textContent = 'Заявка на рассмотрении';
  } else if (info.cooldownActive) {
    $('#promotion-description').textContent = 'Предыдущая заявка была отклонена. Действует КД на повторную подачу.';
    $('#promotion-remaining').textContent = `Повторная заявка доступна ${formatDate(info.cooldownUntil)}`;
    button.disabled = true;
    justification.disabled = true;
    button.textContent = 'КД 1 день';
  } else {
    $('#promotion-description').textContent = 'Заявку на повышение можно подать в любой момент.';
    $('#promotion-remaining').textContent = 'Комментарий к заявке необязателен.';
    button.disabled = false;
    justification.disabled = false;
    button.textContent = 'Подать заявку на повышение';
  }
}

async function submitPromotionRequest() {
  try {
    const justification = String($('#promotion-justification')?.value || '').trim();
    await api('/api/promotion-requests', { method: 'POST', body: JSON.stringify({ justification }) });
    toast('Заявка отправлена на рассмотрение.');
    $('#promotion-justification').value = '';
    await loadDashboard();
  } catch (error) {
    toast(error.message);
  }
}


function pluralEvent(value) {
  const n = Math.abs(Number(value)) % 100;
  const n1 = n % 10;
  if (n > 10 && n < 20) return 'ивентов';
  if (n1 > 1 && n1 < 5) return 'ивента';
  if (n1 === 1) return 'ивент';
  return 'ивентов';
}

function renderDisciplineTable(container, items, manageable = false) {
  container.innerHTML = `
    <table>
      <thead><tr><th>Тип</th><th>Причина</th><th>Выдал</th><th>Дата</th><th>Статус</th>${manageable ? '<th></th>' : ''}</tr></thead>
      <tbody>
        ${items.length ? items.map(item => `
          <tr>
            <td>${item.type === 'strict' ? 'Строгое предупреждение' : 'Устное предупреждение'}</td>
            <td>${escapeHtml(item.reason)}</td>
            <td>${escapeHtml(item.issuer_name || 'Система')}</td>
            <td>${formatDate(item.issued_at)}</td>
            <td><span class="status-text ${item.status === 'active' ? 'active' : ''}">${item.status === 'active' ? 'Активно' : 'Снято'}</span></td>
            ${manageable ? `<td>${item.status === 'active' ? `<button class="table-action remove-discipline" data-id="${item.id}">Снять</button>` : ''}</td>` : ''}
          </tr>`).join('') : `<tr><td colspan="${manageable ? 6 : 5}" class="empty-row">Дисциплинарных записей нет.</td></tr>`}
      </tbody>
    </table>`;
  if (manageable) {
    container.querySelectorAll('.remove-discipline').forEach(button => button.addEventListener('click', () => removeDiscipline(Number(button.dataset.id))));
  }
}

function eventFormulaTitle(event) {
  if (event.formula_version === 'v3') {
    const preparationDivisor = Math.max(1, Number(event.preparation_points || event.preparation_minutes || 0));
    const helperDivisor = Math.max(1, Number(event.helper_points || event.helper_count || 0));
    return `Коэф. времени ${formatPoints(event.duration_points)} × ${Number(event.participant_count || 1)} чел. × (${formatPoints(event.roleplay_points)} RP + ${formatPoints(event.position_points)} должность) ÷ ${formatPoints(preparationDivisor)} мин подготовки ÷ ${formatPoints(helperDivisor)} помощники`;
  }
  if (event.formula_version === 'v2') {
    return `Предыдущая формула: коэф. времени ${formatPoints(event.duration_points)} × ${Number(event.participant_count || 1)} чел. × (${formatPoints(event.roleplay_points)} RP + ${formatPoints(event.position_points)} должность) + ${formatPoints(event.preparation_minutes)} мин подготовки + ${Number(event.helper_count || 0)} помощники`;
  }
  return `Старая формула: должность ${formatPoints(event.position_points)} + время ${formatPoints(event.duration_points)} + RP ${formatPoints(event.roleplay_points)}`;
}

function renderEventsTable(container, events, options = {}) {
  const personal = Boolean(options.personal);
  const columnCount = personal ? 9 : 10;
  container.innerHTML = `
    <table class="events-table ${personal ? 'events-table-personal' : 'events-table-registry'}">
      <colgroup>
        <col class="event-col-name">${personal ? '' : '<col class="event-col-host">'}<col class="event-col-server"><col class="event-col-time"><col class="event-col-people"><col class="event-col-rp"><col class="event-col-preparation"><col class="event-col-helpers"><col class="event-col-points"><col class="event-col-status">
      </colgroup>
      <thead><tr><th>Ивент</th>${personal ? '' : '<th>Организатор</th>'}<th>Сервер</th><th>Время</th><th class="numeric">Люди</th><th>RP</th><th>Подготовка</th><th class="numeric">Помощники</th><th class="numeric">Баллы</th><th>Статус</th></tr></thead>
      <tbody>
        ${events.length ? events.map(event => `
          <tr>
            <td>${escapeHtml(event.name)}</td>
            ${personal ? '' : `<td>${escapeHtml(event.host_name || event.host_steam_id || 'Не привязан')}</td>`}
            <td>${escapeHtml(serverLabel(event.server_scope || event.server_id))}</td>
            <td>${formatDuration(event.duration_seconds)}</td>
            <td class="numeric">${Number(event.participant_count || 1)}</td>
            <td>${escapeHtml(event.roleplay_level || 'NRP')} · ${formatPoints(event.roleplay_points)}</td>
            <td>${formatPoints(event.preparation_minutes || 0)} мин</td>
            <td class="numeric">${Number(event.helper_count || 0)}</td>
            <td class="numeric points-positive" title="${escapeHtml(eventFormulaTitle(event))}">${Number(event.points_awarded) > 0 ? `+${formatPoints(event.points_awarded)}` : '0'}</td>
            <td><span class="status-text ${event.status}">${statusName(event.status)}</span></td>
          </tr>`).join('') : `<tr><td colspan="${columnCount}" class="empty-row">Ивенты пока не проводились.</td></tr>`}
      </tbody>
    </table>`;
}

async function loadDashboard() {
  const data = await api('/api/me/dashboard');
  state.dashboard = data;
  renderProfile();
}

function renderEventRules() {
  const durationRules = [
    ['1–9 минут', 1],
    ['10–20 минут', 2],
    ['21–30 минут', 3],
    ['Более 30 минут', 4]
  ];
  $('#event-rule-cards').innerHTML = durationRules.map(([range, points]) => `
    <div class="rule-card"><span>${range}</span><b><strong>${points}</strong> коэф.</b></div>
  `).join('');
  const roleplayRules = Object.entries(state.config?.roleplayRules || { NRP: 1, LRP: 2, MRP: 3, HRP: 4, FRP: 5 });
  $('#roleplay-rule-cards').innerHTML = roleplayRules.map(([level, points]) => `
    <div class="rule-card"><span>${level}</span><b><strong>${points}</strong> коэф.</b></div>
  `).join('');
}

async function loadEvents() {
  try {
    const data = await api('/api/events?limit=200');
    state.events = data.events;
    renderEventsTable($('#events-table'), state.events);
  } catch (error) {
    $('#events-table').innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  }
}

async function loadRanking() {
  try {
    const data = await api('/api/ranking');
    state.ranking = data.users;
    const top = state.ranking.slice(0, 3);
    const ordered = top.length === 3 ? [top[1], top[0], top[2]] : top;
    $('#ranking-podium').innerHTML = ordered.map(user => {
      const place = state.ranking.indexOf(user) + 1;
      const deactivated = isDeactivatedUser(user);
      return `<article class="podium-card ${place === 1 ? 'first' : ''} ${deactivated ? 'deactivated' : ''}">
        <span class="place">${place}</span>${avatarHtml(user, 'avatar-lg')}
        <h3>${escapeHtml(user.nickname)}</h3><p>${escapeHtml(user.position || 'Администратор')}</p>
        ${deactivated ? '<span class="former-admin-label">ДЕАКТИВИРОВАН</span>' : ''}
        <div class="podium-score">${formatPoints(user.event_points)} балл.</div>
      </article>`;
    }).join('') || '<p class="muted">Рейтинг пока пуст.</p>';
    $('#ranking-table').innerHTML = `
      <table><thead><tr><th>Место</th><th>Администратор</th><th>Должность</th><th class="numeric">Ивенты</th><th class="numeric">Время</th><th class="numeric">Баллы</th></tr></thead>
      <tbody>${state.ranking.length ? state.ranking.map((user, index) => `
        <tr class="${isDeactivatedUser(user) ? 'deactivated-row' : ''}"><td>${index + 1}</td><td>${escapeHtml(user.nickname)}${isDeactivatedUser(user) ? ' <span class="former-admin-inline">деактивирован</span>' : ''}</td><td>${escapeHtml(user.position || '—')}</td><td class="numeric">${user.event_count}</td><td class="numeric">${formatDuration(user.total_event_seconds)}</td><td class="numeric points-positive">${formatPoints(user.event_points)}</td></tr>
      `).join('') : '<tr><td colspan="6" class="empty-row">Данных пока нет.</td></tr>'}</tbody></table>`;
  } catch (error) {
    $('#ranking-table').innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  }
}

function filteredUsers() {
  const query = ($('#staff-search').value || '').toLowerCase().trim();
  const filter = $('#staff-filter').value;
  return state.users.filter(user => {
    const matchesServer = userServerScope(user) === state.staffServerScope;
    const matchesQuery = [user.nickname, user.position, serverLabel(userServerScope(user)), user.discordUsername, user.discordId, user.steamUsername, user.steamId]
      .some(value => String(value || '').toLowerCase().includes(query));
    const matchesStatus = filter === 'all'
      || (filter === 'approved' && user.approved && !isDeactivatedUser(user))
      || (filter === 'pending' && !user.approved)
      || (filter === 'deactivated' && isDeactivatedUser(user));
    return matchesServer && matchesQuery && matchesStatus;
  });
}

function renderDepartmentTabs() {
  $$('.department-tab').forEach(button => {
    const serverScope = normalizeServerScopeClient(button.dataset.serverScope);
    const count = state.users.filter(user => userServerScope(user) === serverScope).length;
    button.classList.toggle('active', serverScope === state.staffServerScope);
    const counter = button.querySelector('b');
    if (counter) counter.textContent = String(count);
  });
}

function renderStaff() {
  renderDepartmentTabs();
  const users = filteredUsers();
  $('#staff-grid').innerHTML = users.map(user => `
    <article class="staff-card ${user.approved ? '' : 'pending'} ${isDeactivatedUser(user) ? 'deactivated' : ''}">
      <div class="staff-top">
        ${avatarHtml(user, 'avatar-lg')}
        <div><h3>${escapeHtml(user.nickname)}</h3><p>${escapeHtml(user.position || 'Должность не назначена')}</p>
          ${isDeactivatedUser(user) ? '<span class="former-admin-label">БОЛЬШЕ НЕ В СОСТАВЕ</span>' : ''}
          <div class="staff-badges"><span class="tiny-badge department-badge">${escapeHtml(serverLabel(userServerScope(user)))}</span><span class="tiny-badge">L${user.accessLevel}</span><span class="tiny-badge">${user.approved ? escapeHtml(user.status) : 'Ожидает подтверждения'}</span></div>
        </div>
      </div>
      <div class="staff-stats">
        <div class="staff-stat"><span>Баллы</span><b>${formatPoints(user.adminPoints)} Б</b></div>
        <div class="staff-stat"><span>Ивенты</span><b>${user.eventCount}</b></div>
        <div class="staff-stat"><span>Устные предупреждения</span><b>${user.verbalWarnings}/3</b></div>
        <div class="staff-stat"><span>Строгие предупреждения</span><b>${user.strictReprimands}/3</b></div>
      </div>
      <div class="connection-line">
        <span class="${user.discordLinked ? 'connection-ok' : 'connection-missing'}">Discord: ${user.discordLinked ? escapeHtml(user.discordUsername || 'привязан') : 'не привязан'}</span>
        <span>·</span>
        <span class="${user.steamLinked ? 'connection-ok' : 'connection-missing'}">Steam: ${user.steamLinked ? escapeHtml(user.steamUsername || 'привязан') : 'не привязан'}</span>
      </div>
      <div class="card-actions">
        <button class="outline-button view-profile-btn" data-id="${user.id}" type="button">Досье</button>
        ${canManage(user) ? `<button class="outline-button edit-user-btn" data-id="${user.id}" type="button">Изменить</button>` : ''}
      </div>
    </article>
  `).join('') || '<p class="muted">Сотрудники не найдены.</p>';
  $$('.view-profile-btn').forEach(button => button.addEventListener('click', () => openStaffProfile(Number(button.dataset.id))));
  $$('.edit-user-btn').forEach(button => button.addEventListener('click', () => openUserDialog(Number(button.dataset.id))));
}

async function loadPositions() {
  const data = await api('/api/positions');
  state.positions = data.positions;
  renderPositionManager();
}

async function loadUsers() {
  const data = await api('/api/users');
  state.users = data.users;
  renderStaff();
}

function openUserDialog(id = null) {
  const form = $('#user-form');
  form.reset();
  form.elements.id.value = '';
  form.elements.login.disabled = Boolean(id);
  form.elements.password.required = !id;
  form.elements.approved.checked = true;
  form.elements.status.value = 'Активен';
  form.elements.serverScope.value = state.staffServerScope || 'OnlyEvents';
  form.elements.serverScope.disabled = state.me.role !== 'admin';
  form.elements.accessLevel.value = '1';
  form.elements.role.disabled = false;
  form.elements.positionId.disabled = !canManagePositions();
  renderPositionOptions();
  configureRoleSelect();
  $('#user-form-error').textContent = '';
  $('#user-modal-title').textContent = id ? 'Карточка сотрудника' : 'Новый сотрудник';

  if (id) {
    const user = state.users.find(item => item.id === id);
    if (!user) return;
    form.elements.id.value = user.id;
    form.elements.login.value = user.login || '';
    form.elements.nickname.value = user.nickname;
    renderPositionOptions(user.positionId);
    form.elements.positionId.value = user.positionId || '';
    form.elements.role.value = user.role;
    form.elements.positionId.disabled = !canManagePositions();
    configureRoleSelect(user);
    form.elements.accessLevel.value = user.accessLevel;
    form.elements.strictReprimands.value = user.strictReprimands;
    form.elements.verbalWarnings.value = user.verbalWarnings;
    form.elements.discordId.value = user.discordId || '';
    form.elements.discordUsername.value = user.discordUsername || '';
    form.elements.steamId.value = user.steamId || '';
    form.elements.steamUsername.value = user.steamUsername || '';
    form.elements.serverScope.value = userServerScope(user);
    form.elements.status.value = isDeactivatedUser(user) ? 'Деактивирован' : 'Активен';
    form.elements.approved.checked = user.approved;
  }
  $('#user-dialog').showModal();
}

async function submitUser(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form));
  const id = Number(values.id || 0);
  const payload = {
    login: values.login,
    password: values.password || undefined,
    nickname: values.nickname,
    serverScope: values.serverScope,
    role: values.role || undefined,
    accessLevel: Number(values.accessLevel),
    strictReprimands: Number(values.strictReprimands),
    verbalWarnings: Number(values.verbalWarnings),
    discordId: values.discordId,
    discordUsername: values.discordUsername,
    steamId: values.steamId,
    steamUsername: values.steamUsername,
    status: values.status,
    approved: form.elements.approved.checked
  };
  if (!form.elements.positionId.disabled) payload.positionId = values.positionId ? Number(values.positionId) : null;
  if (form.elements.role.disabled) delete payload.role;
  try {
    await api(id ? `/api/users/${id}` : '/api/users', { method: id ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
    $('#user-dialog').close();
    await loadUsers();
    if (id === state.me.id) await loadDashboard();
    toast(id ? 'Досье обновлено.' : 'Аккаунт создан.');
  } catch (error) {
    $('#user-form-error').textContent = error.message;
  }
}

function renderPositionManager() {
  const container = $('#position-list');
  if (!container) return;
  container.innerHTML = state.positions.map(position => `
    <div class="position-row">
      <div><b>${escapeHtml(position.name)}</b><small>${position.isSystem ? 'Системная должность' : `Создал: ${escapeHtml(position.createdByName || 'администратор')}`}</small></div>
      <label class="position-minimum">Баллы за должность<input class="position-minimum-input" data-id="${position.id}" type="number" min="0" max="100" step="0.5" value="${position.minimumPoints}" /></label>
      <span>${position.assignedCount} назнач.</span>
      ${position.isSystem ? '<span class="position-lock">LOCK</span>' : `<button class="outline-button danger delete-position-btn" data-id="${position.id}" type="button">Удалить</button>`}
    </div>
  `).join('') || '<p class="muted">Должностей пока нет.</p>';
  $$('.position-minimum-input').forEach(input => input.addEventListener('change', () => updatePositionMinimum(Number(input.dataset.id), Number(input.value))));
  $$('.delete-position-btn').forEach(button => button.addEventListener('click', () => deletePosition(Number(button.dataset.id))));
}

function openPositionDialog() {
  $('#position-form').reset();
  $('#position-form-error').textContent = '';
  renderPositionManager();
  $('#position-dialog').showModal();
}

async function submitPosition(event) {
  event.preventDefault();
  const form = event.currentTarget;
  $('#position-form-error').textContent = '';
  try {
    await api('/api/positions', { method: 'POST', body: JSON.stringify({ name: form.elements.name.value, minimumPoints: Number(form.elements.minimumPoints.value || 0) }) });
    form.reset();
    await loadPositions();
    toast('Должность создана.');
  } catch (error) {
    $('#position-form-error').textContent = error.message;
  }
}

async function updatePositionMinimum(id, minimumPoints) {
  try {
    await api(`/api/positions/${id}`, { method: 'PATCH', body: JSON.stringify({ minimumPoints }) });
    const position = state.positions.find(item => item.id === id);
    if (position) position.minimumPoints = minimumPoints;
    toast('Минимум должности обновлён.');
  } catch (error) {
    toast(error.message);
    await loadPositions();
  }
}

async function deletePosition(id) {
  const position = state.positions.find(item => item.id === id);
  if (!position || !confirm(`Удалить должность «${position.name}»?`)) return;
  try {
    await api(`/api/positions/${id}`, { method: 'DELETE' });
    await loadPositions();
    toast('Должность удалена.');
  } catch (error) {
    toast(error.message);
  }
}

async function openStaffProfile(id) {
  try {
    const data = await api(`/api/users/${id}/profile`);
    const user = data.user;
    $('#staff-profile-title').textContent = user.nickname;
    $('#staff-profile-body').innerHTML = `
      <div class="profile-summary ${isDeactivatedUser(user) ? 'deactivated-profile' : ''}">${avatarHtml(user, 'avatar-lg')}<div><h2>${escapeHtml(user.nickname)}</h2><p>${escapeHtml(user.position || 'Не назначена')} · допуск ${user.accessLevel}</p>${isDeactivatedUser(user) ? '<span class="former-admin-label">ДЕАКТИВИРОВАН · БОЛЬШЕ НЕ АДМИНИСТРАТОР</span>' : ''}</div></div>
      <div class="metric-grid">
        <div class="metric-card" data-code="PTS"><span>Баллы</span><strong>${user.eventPoints}</strong></div>
        <div class="metric-card" data-code="EVT"><span>Ивенты</span><strong>${user.eventCount}</strong></div>
        <div class="metric-card" data-code="VRB"><span>Устные предупреждения</span><strong>${user.verbalWarnings}/3</strong></div>
        <div class="metric-card" data-code="STR"><span>Строгие предупреждения</span><strong>${user.strictReprimands}/3</strong></div>
      </div>
      ${canManage(user) ? `<div class="profile-modal-actions"><button id="issue-discipline-btn" class="primary" type="button">Выдать предупреждение</button><button id="edit-from-profile-btn" class="outline-button" type="button">Изменить досье</button></div>` : ''}
      <div class="panel-title"><span>Д-A</span><div><p>ДИСЦИПЛИНА</p><h3>Предупреждения</h3></div></div>
      <div id="staff-discipline-table" class="responsive-table"></div>
      <div class="panel-title"><span>Д-B</span><div><p>АРХИВ</p><h3>Ивенты</h3></div></div>
      <div id="staff-events-table" class="responsive-table"></div>`;
    renderDisciplineTable($('#staff-discipline-table'), data.discipline, canManage(user));
    renderEventsTable($('#staff-events-table'), data.events, { personal: true });
    $('#issue-discipline-btn')?.addEventListener('click', () => openDisciplineDialog(user.id));
    $('#edit-from-profile-btn')?.addEventListener('click', () => { $('#profile-dialog').close(); openUserDialog(user.id); });
    $('#profile-dialog').showModal();
  } catch (error) {
    toast(error.message);
  }
}

function openDisciplineDialog(userId) {
  const form = $('#discipline-form');
  form.reset();
  form.elements.userId.value = userId;
  $('#discipline-form-error').textContent = '';
  $('#discipline-dialog').showModal();
}

async function submitDiscipline(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form));
  try {
    await api(`/api/users/${values.userId}/discipline`, { method: 'POST', body: JSON.stringify(values) });
    $('#discipline-dialog').close();
    $('#profile-dialog').close();
    await loadUsers();
    await openStaffProfile(Number(values.userId));
    toast('Взыскание зафиксировано.');
  } catch (error) {
    $('#discipline-form-error').textContent = error.message;
  }
}

async function removeDiscipline(id) {
  if (!confirm('Снять это предупреждение?')) return;
  try {
    await api(`/api/discipline/${id}`, { method: 'DELETE' });
    $('#profile-dialog').close();
    await loadUsers();
    await loadDashboard();
    toast('Взыскание снято.');
  } catch (error) {
    toast(error.message);
  }
}

function openAvatarDialog(id = state.me.id) {
  $('#avatar-form').reset();
  $('#avatar-form').elements.userId.value = id;
  $('#avatar-form-error').textContent = '';
  $('#avatar-dialog').showModal();
}

async function submitAvatar(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const userId = form.elements.userId.value;
  const data = new FormData();
  data.append('avatar', form.elements.avatar.files[0]);
  try {
    await api(`/api/users/${userId}/avatar`, { method: 'POST', body: data });
    $('#avatar-dialog').close();
    await loadDashboard();
    await loadUsers();
    toast('Фотография обновлена.');
  } catch (error) {
    $('#avatar-form-error').textContent = error.message;
  }
}

async function unlinkIntegration(provider) {
  if (!confirm(`Отвязать ${provider === 'discord' ? 'Discord' : 'Steam'}?`)) return;
  try {
    await api(`/api/integrations/${provider}/unlink`, { method: 'POST' });
    await loadDashboard();
    toast('Интеграция отключена.');
  } catch (error) {
    toast(error.message);
  }
}

function shopStatusLabel(status) {
  return ({ pending: 'Ожидает выдачи', issued: 'Выдано' })[status] || status;
}

function renderShop() {
  const data = state.shop || { items: [], purchases: [], managerPurchases: [] };
  $('#shop-balance').textContent = formatPoints(data.balance || 0);
  $('#shop-message').textContent = data.message || 'Покупка оформляется как заявка на ручную выдачу.';
  $('#shop-items').innerHTML = (data.items || []).map(item => {
    const affordable = Number(data.balance || 0) >= Number(item.price || 0);
    const visual = item.image
      ? `<div class="shop-item-visual"><img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" loading="lazy" /></div>`
      : `<div class="shop-item-visual shop-item-placeholder"><span>OMEGA-1</span><small>Изображение не добавлено</small></div>`;
    return `<article class="shop-item-card">
      ${visual}
      <div class="shop-item-content">
        <span class="shop-item-term">1 МЕСЯЦ</span>
        <h3>${escapeHtml(item.name)}</h3>
        <div class="shop-item-price">${formatPoints(item.price)} <small>Б</small></div>
        <button class="primary shop-buy-btn" data-item-id="${escapeHtml(item.id)}" type="button" ${affordable ? '' : 'disabled'}>${affordable ? 'Купить' : 'Недостаточно баллов'}</button>
      </div>
    </article>`;
  }).join('') || '<p class="muted">Товары не настроены.</p>';

  const myPurchases = data.purchases || [];
  $('#shop-my-purchases').innerHTML = `<table><thead><tr><th>Товар</th><th>Стоимость</th><th>Дата</th><th>Статус</th><th>Выдал</th><th>Действует до</th></tr></thead>
    <tbody>${myPurchases.length ? myPurchases.map(order => `<tr>
      <td>${escapeHtml(order.item_name)}</td><td>${formatPoints(order.price)} Б</td><td>${formatDate(order.created_at)}</td>
      <td><span class="shop-status ${escapeHtml(order.status)}">${shopStatusLabel(order.status)}</span></td>
      <td>${escapeHtml(order.issuer_name || '—')}</td><td>${order.expires_at ? formatDate(order.expires_at) : '—'}</td>
    </tr>`).join('') : '<tr><td colspan="6" class="empty-row">Покупок пока нет.</td></tr>'}</tbody></table>`;

  const managerPanel = $('#shop-manager-panel');
  managerPanel.classList.toggle('hidden', !data.canFulfill);
  if (data.canFulfill) {
    const orders = data.managerPurchases || [];
    $('#shop-manager-purchases').innerHTML = `<table><thead><tr><th>№</th><th>Покупатель</th><th>Связь</th><th>Сервер</th><th>Товар</th><th>Дата</th><th>Статус</th><th></th></tr></thead>
      <tbody>${orders.length ? orders.map(order => `<tr>
        <td>${order.id}</td>
        <td>${escapeHtml(order.buyer_name || '—')}</td>
        <td><small>DS: ${escapeHtml(order.discord_username || order.discord_id || '—')}<br>Steam: ${escapeHtml(order.steam_username || order.steam_id || '—')}</small></td>
        <td>${escapeHtml(serverLabel(order.server_scope))}</td>
        <td>${escapeHtml(order.item_name)}<br><small>${formatPoints(order.price)} Б · 1 месяц</small></td>
        <td>${formatDate(order.created_at)}</td>
        <td><span class="shop-status ${escapeHtml(order.status)}">${shopStatusLabel(order.status)}</span>${order.note ? `<br><small>${escapeHtml(order.note)}</small>` : ''}</td>
        <td>${order.status === 'pending' ? `<button class="primary shop-issue-btn" data-purchase-id="${order.id}" type="button">Всё готово</button>` : `<small>${escapeHtml(order.issuer_name || 'Администратор')}<br>до ${formatDate(order.expires_at)}</small>`}</td>
      </tr>`).join('') : '<tr><td colspan="8" class="empty-row">Заказов пока нет.</td></tr>'}</tbody></table>`;
  }

  $$('.shop-buy-btn').forEach(button => button.addEventListener('click', () => buyShopItem(button.dataset.itemId)));
  $$('.shop-issue-btn').forEach(button => button.addEventListener('click', () => issueShopPurchase(Number(button.dataset.purchaseId))));
}

async function buyShopItem(itemId) {
  const item = state.shop?.items?.find(entry => entry.id === itemId);
  if (!item) return;
  if (!confirm(`Купить «${item.name}» на 1 месяц за ${formatPoints(item.price)} баллов? Награда будет выдана администратором вручную.`)) return;
  try {
    await api('/api/shop/purchases', { method: 'POST', body: JSON.stringify({ itemId }) });
    toast('Покупка оформлена и ожидает ручной выдачи.');
    await Promise.all([loadShop(), loadDashboard()]);
  } catch (error) {
    toast(error.message);
  }
}

async function issueShopPurchase(purchaseId) {
  const note = prompt('Подтвердите, что товар полностью выдан. Комментарий можно оставить пустым:', '');
  if (note === null) return;
  try {
    await api(`/api/shop/purchases/${purchaseId}/issue`, { method: 'PATCH', body: JSON.stringify({ note }) });
    toast('Готово. Покупателю отправлено крупное уведомление о выдаче.');
    await loadShop();
  } catch (error) {
    toast(error.message);
  }
}

async function loadShop() {
  try {
    state.shop = await api('/api/shop');
    renderShop();
  } catch (error) {
    $('#shop-message').textContent = error.message;
  }
}

function conversationTitle(conversation) {
  if (conversation.type === 'group') return conversation.title;
  return conversation.members.find(member => member.id !== state.me.id)?.nickname || 'Личный канал';
}

function renderConversations() {
  $('#conversation-list').innerHTML = state.conversations.map(conversation => `
    <button class="conversation-item ${state.activeConversationId === conversation.id ? 'active' : ''}" data-id="${conversation.id}" type="button">
      <strong>${escapeHtml(conversationTitle(conversation))}</strong>
      <span>${escapeHtml(conversation.last_message || (conversation.type === 'group' ? `${conversation.members.length} участников` : 'Канал создан'))}</span>
    </button>
  `).join('') || '<p class="muted small">Каналов пока нет.</p>';
  $$('.conversation-item').forEach(button => button.addEventListener('click', () => openConversation(Number(button.dataset.id))));
}

async function loadConversations() {
  const data = await api('/api/conversations');
  state.conversations = data.conversations;
  renderConversations();
}

async function openConversation(id) {
  state.activeConversationId = id;
  renderConversations();
  const conversation = state.conversations.find(item => item.id === id);
  if (!conversation) return;
  $('#chat-empty').classList.add('hidden');
  $('#chat-active').classList.remove('hidden');
  $('#chat-header').innerHTML = `<strong>${escapeHtml(conversationTitle(conversation))}</strong><span>${conversation.type === 'group' ? `${conversation.members.length} участников` : 'Защищённый личный канал'}</span>`;
  const data = await api(`/api/conversations/${id}/messages`);
  renderMessages(data.messages);
  state.socket?.emit('join_conversation', id);
}

function renderMessages(messages) {
  const container = $('#messages');
  container.innerHTML = messages.map(messageHtml).join('');
  container.scrollTop = container.scrollHeight;
}

function messageHtml(message) {
  const own = message.sender_id === state.me.id;
  return `<div class="message ${own ? 'own' : ''}"><div class="message-head"><b>${escapeHtml(message.nickname)}</b><span>${formatDate(message.created_at)}</span></div><p>${escapeHtml(message.body)}</p></div>`;
}

function openChatDialog() {
  $('#chat-form').reset();
  $('#chat-form-error').textContent = '';
  $('#group-title-label').classList.add('hidden');
  $('#member-picker').innerHTML = state.users.filter(user => user.id !== state.me.id && !isDeactivatedUser(user)).map(user => `
    <label class="member-option"><input type="checkbox" name="memberIds" value="${user.id}">${avatarHtml(user, 'mini-avatar')}<span>${escapeHtml(user.nickname)} · L${user.accessLevel}</span></label>
  `).join('');
  $('#chat-dialog').showModal();
}

async function submitChat(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const type = form.elements.type.value;
  const memberIds = [...form.querySelectorAll('input[name="memberIds"]:checked')].map(input => Number(input.value));
  if (type === 'direct' && memberIds.length !== 1) {
    $('#chat-form-error').textContent = 'Для личного чата выберите одного сотрудника.';
    return;
  }
  try {
    const data = await api('/api/conversations', { method: 'POST', body: JSON.stringify({ type, title: form.elements.title.value, memberIds }) });
    $('#chat-dialog').close();
    await loadConversations();
    await openConversation(data.id);
  } catch (error) {
    $('#chat-form-error').textContent = error.message;
  }
}

function reportStatusName(status) {
  return ({ pending: 'Ожидает решения', approved: 'Одобрен', rejected: 'Отклонён', cancelled: 'Отменён' })[status] || status;
}

function renderReports() {
  const container = $('#promotion-requests-list');
  if (!container) return;
  container.innerHTML = state.reports.map(report => `
    <article class="report-card ${escapeHtml(report.status)}">
      <div class="report-card-head"><span>РАПОРТ №${String(report.id).padStart(4, '0')}</span><b>${reportStatusName(report.status)}</b></div>
      <h3>${escapeHtml(report.nickname)}</h3>
      <div class="report-route"><span>${escapeHtml(report.from_position || 'Без должности')}</span><i>→</i><strong>${escapeHtml(report.to_position)}</strong></div>
      <dl><div><dt>Баллы на момент подачи</dt><dd>${formatPoints(report.points_snapshot)} Б</dd></div><div><dt>Требования</dt><dd>Не требуются</dd></div><div><dt>Подан</dt><dd>${formatDate(report.created_at)}</dd></div></dl>
      <div class="report-justification"><span>ОБОСНОВАНИЕ ПОВЫШЕНИЯ</span><p>${escapeHtml(report.justification || 'Обоснование отсутствует')}</p></div>
      ${report.comment ? `<p class="report-comment">${escapeHtml(report.comment)}</p>` : ''}
      ${report.status === 'pending' ? `<div class="report-actions"><button class="outline-button danger report-decision" data-id="${report.id}" data-decision="rejected">Отклонить</button><button class="primary report-decision" data-id="${report.id}" data-decision="approved">Одобрить</button></div>` : `<small class="report-reviewer">Рассмотрел: ${escapeHtml(report.reviewer_name || 'Администратор')}</small>`}
    </article>
  `).join('') || '<div class="empty-state compact"><h3>Очередь пуста</h3><p>Новые рапорты появятся здесь автоматически.</p></div>';
  $$('.report-decision').forEach(button => button.addEventListener('click', () => decideReport(Number(button.dataset.id), button.dataset.decision)));
}

function renderPointsUsers() {
  const select = $('#points-user-select');
  if (!select) return;
  const previous = Number(select.value || 0);
  select.innerHTML = state.users.filter(user => user.approved && !isDeactivatedUser(user)).map(user =>
    `<option value="${user.id}" ${user.id === previous ? 'selected' : ''}>${escapeHtml(user.nickname)} · ${formatPoints(user.adminPoints)} Б</option>`
  ).join('');
}

function renderPointsHistory() {
  const container = $('#points-history');
  if (!container) return;
  container.innerHTML = state.pointsHistory.map(item => `
    <div class="points-history-row"><span class="${item.amount > 0 ? 'plus' : 'minus'}">${item.amount > 0 ? '+' : ''}${formatPoints(item.amount)} Б</span><div><b>${escapeHtml(item.reason)}</b><small>${formatDate(item.created_at)} · ${escapeHtml(item.actor_name || 'Администратор')} · баланс ${formatPoints(item.balance_after)} Б</small></div></div>
  `).join('') || '<p class="muted">Операций по выбранному сотруднику нет.</p>';
}

async function loadPointHistory(userId = null) {
  const selected = Number(userId || $('#points-user-select')?.value || 0);
  if (!selected) { state.pointsHistory = []; renderPointsHistory(); return; }
  try {
    const data = await api(`/api/admin/points/history?userId=${selected}`);
    state.pointsHistory = data.transactions;
    renderPointsHistory();
  } catch (error) {
    $('#points-history').innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  }
}

async function loadReports() {
  try {
    const data = await api('/api/promotion-requests');
    state.reports = data.requests;
    renderReports();
    renderPointsUsers();
    await loadPointHistory();
  } catch (error) {
    $('#promotion-requests-list').innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  }
}

function decideReport(id, decision) {
  const report = state.reports.find(item => Number(item.id) === Number(id));
  if (!report) return;
  const form = $('#report-decision-form');
  form.reset();
  form.elements.requestId.value = String(id);
  form.elements.decision.value = decision;
  $('#report-decision-error').textContent = '';
  $('#report-decision-route').textContent = `${report.nickname}: ${report.from_position || 'Без должности'} → ${report.to_position}`;
  const rejected = decision === 'rejected';
  $('#report-decision-title').textContent = rejected ? 'Отклонить рапорт' : 'Одобрить повышение';
  $('#report-decision-label').firstChild.textContent = rejected ? 'Причина отклонения' : 'Комментарий к решению';
  form.elements.comment.required = rejected;
  form.elements.comment.placeholder = rejected
    ? 'Конкретно укажите, что сотруднику необходимо исправить'
    : 'Необязательный комментарий для сотрудника';
  $('#report-decision-help').textContent = rejected
    ? 'Причина обязательна. После отклонения сотрудник получит КД на 1 день.'
    : 'После одобрения должность изменится. Баллы сохранятся, КД не будет.';
  $('#report-decision-submit').textContent = rejected ? 'Отклонить и уведомить' : 'Одобрить и повысить';
  $('#report-decision-submit').classList.toggle('danger-action', rejected);
  $('#report-decision-dialog').showModal();
  setTimeout(() => form.elements.comment.focus(), 0);
}

async function submitReportDecision(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const id = Number(form.elements.requestId.value);
  const decision = form.elements.decision.value;
  const comment = String(form.elements.comment.value || '').trim();
  $('#report-decision-error').textContent = '';
  if (decision === 'rejected' && comment.length < 3) {
    $('#report-decision-error').textContent = 'Укажите причину отклонения.';
    return;
  }
  try {
    await api(`/api/promotion-requests/${id}`, { method: 'PATCH', body: JSON.stringify({ decision, comment }) });
    $('#report-decision-dialog').close();
    toast(decision === 'approved' ? 'Повышение утверждено. Сотрудник уведомлён.' : 'Рапорт отклонён. Причина отправлена сотруднику.');
    await Promise.all([loadReports(), loadUsers(), loadNotifications()]);
  } catch (error) { $('#report-decision-error').textContent = error.message; }
}

async function submitPoints(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form));
  $('#points-form-error').textContent = '';
  try {
    const data = await api('/api/admin/points', { method: 'POST', body: JSON.stringify({ userId: Number(values.userId), amount: Number(values.amount), reason: values.reason }) });
    toast(`Баланс изменён на ${data.amount > 0 ? '+' : ''}${formatPoints(data.amount)} Б.`);
    form.elements.amount.value = '';
    form.elements.reason.value = '';
    await Promise.all([loadUsers(), loadDashboard()]);
    renderPointsUsers();
    $('#points-user-select').value = String(values.userId);
    await loadPointHistory(values.userId);
  } catch (error) { $('#points-form-error').textContent = error.message; }
}

async function loadAudit() {
  try {
    const data = await api('/api/audit');
    const names = {
      user_registered: 'Создано личное досье', user_created: 'Создан аккаунт', user_updated: 'Изменено досье', user_deleted: 'Удалён аккаунт',
      avatar_updated: 'Обновлена фотография', discord_linked: 'Привязан Discord', discord_unlinked: 'Отвязан Discord', steam_linked: 'Привязан Steam', steam_unlinked: 'Отвязан Steam',
      discipline_issued: 'Выдано предупреждение', discipline_removed: 'Снято предупреждение', event_started: 'Ивент начат', event_completed: 'Ивент завершён', event_cancelled: 'Ивент отменён',
      event_points_adjusted: 'Скорректированы Админ-баллы за ивент', admin_points_changed: 'Начислены или списаны Админ-баллы', promotion_requested: 'Подан рапорт', promotion_approved: 'Повышение одобрено', promotion_rejected: 'Рапорт отклонён', position_created: 'Создана должность', position_deleted: 'Удалена должность'
    };
    $('#audit-list').innerHTML = data.logs.map(log => `
      <div class="audit-entry"><time>${formatDate(log.created_at)}</time><div><b>${escapeHtml(names[log.action] || log.action)}</b><small>${escapeHtml(log.actor_name || 'Система')} → ${escapeHtml(log.target_name || '—')}</small></div></div>
    `).join('') || '<p class="muted">Записей нет.</p>';
  } catch (error) {
    $('#audit-list').innerHTML = `<p class="error">${escapeHtml(error.message)}</p>`;
  }
}

function connectSocket() {
  if (state.socket) return;
  state.socket = io();
  state.socket.on('new_message', ({ conversationId, message }) => {
    if (state.activeConversationId === conversationId) {
      $('#messages').insertAdjacentHTML('beforeend', messageHtml(message));
      $('#messages').scrollTop = $('#messages').scrollHeight;
    }
    loadConversations();
  });
  state.socket.on('notification', notification => {
    state.notifications = [notification, ...state.notifications.filter(item => Number(item.id) !== Number(notification.id))].slice(0, 50);
    if (!notification.is_read) state.unreadNotifications += 1;
    renderNotifications();
    enqueueCriticalNotifications([notification]);
    if (!CRITICAL_NOTIFICATION_TYPES.has(notification.type)) toast(notification.title || 'Новое уведомление');
  });
}

async function enterApp(user) {
  state.me = user;
  $('#login-screen').classList.add('hidden');
  $('#app').classList.remove('hidden');
  applyPermissions();
  renderCurrentUser();
  renderEventRules();
  await loadPositions();
  await Promise.all([loadDashboard(), loadUsers(), loadNotifications()]);
  connectSocket();
  clearInterval(state.notificationPoller);
  state.notificationPoller = setInterval(() => {
    if (!document.hidden) loadNotifications();
  }, 45000);
  const requested = location.hash.replace('#', '') || 'profile';
  setView(requested, false);
  const integration = new URLSearchParams(location.search).get('integration');
  if (integration) {
    const messages = {
      'discord-ok': 'Discord успешно привязан.', 'discord-error': 'Не удалось привязать Discord.',
      'steam-ok': 'Steam успешно привязан.', 'steam-error': 'Не удалось привязать Steam.'
    };
    toast(messages[integration] || 'Интеграция обработана.');
    history.replaceState(null, '', `${location.pathname}#profile`);
  }
}

function showAuthForm(mode) {
  const login = mode === 'login';
  $('#login-form').classList.toggle('hidden', !login);
  $('#register-form').classList.toggle('hidden', login);
  $('#show-login').classList.toggle('active', login);
  $('#show-register').classList.toggle('active', !login);
}

async function boot() {
  try {
    state.config = await api('/api/config');
    $('#show-register').classList.toggle('hidden', !state.config.allowRegistration);
    $('#registration-code-label').classList.toggle('hidden', !state.config.registrationCodeRequired);
  } catch {}
  try {
    const data = await api('/api/me');
    await enterApp(data.user);
  } catch {
    $('#login-screen').classList.remove('hidden');
  }
}

$('#show-login').addEventListener('click', () => showAuthForm('login'));
$('#show-register').addEventListener('click', () => showAuthForm('register'));
$('#login-form').addEventListener('submit', async event => {
  event.preventDefault();
  $('#login-error').textContent = '';
  const values = Object.fromEntries(new FormData(event.currentTarget));
  try {
    const data = await api('/api/auth/login', { method: 'POST', body: JSON.stringify(values) });
    await enterApp(data.user);
  } catch (error) {
    $('#login-error').textContent = error.message;
  }
});
$('#register-form').addEventListener('submit', async event => {
  event.preventDefault();
  $('#register-error').textContent = '';
  const values = Object.fromEntries(new FormData(event.currentTarget));
  try {
    const data = await api('/api/auth/register', { method: 'POST', body: JSON.stringify(values) });
    await enterApp(data.user);
  } catch (error) {
    $('#register-error').textContent = error.message;
  }
});
$('#logout-btn').addEventListener('click', async () => {
  await api('/api/auth/logout', { method: 'POST' });
  location.reload();
});
$('#mobile-menu-btn').addEventListener('click', () => $('#main-nav').classList.toggle('open'));
$$('[data-view]').forEach(button => button.addEventListener('click', event => {
  event.preventDefault();
  setView(button.dataset.view);
}));
$('#promotion-request-btn').addEventListener('click', submitPromotionRequest);
$('#notifications-btn').addEventListener('click', event => {
  event.stopPropagation();
  setNotificationsOpen($('#notifications-panel').classList.contains('hidden'));
});
$('#close-notifications-btn').addEventListener('click', () => setNotificationsOpen(false));
$('#open-all-notifications-btn').addEventListener('click', event => { event.stopPropagation(); setNotificationsOpen(true); });
$('#mark-all-notifications-btn').addEventListener('click', markAllNotificationsRead);
$('#critical-notification-confirm').addEventListener('click', closeCriticalNotification);
$('#critical-notification-close').addEventListener('click', closeCriticalNotification);
document.addEventListener('click', event => {
  if (!event.target.closest('.notification-center')) setNotificationsOpen(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    setNotificationsOpen(false);
    if (state.criticalNotificationActiveId) closeCriticalNotification();
  }
});
$('#refresh-reports-btn').addEventListener('click', loadReports);
$('#report-decision-form').addEventListener('submit', submitReportDecision);
$('#points-form').addEventListener('submit', submitPoints);
$('#points-user-select').addEventListener('change', event => loadPointHistory(event.target.value));
$('#refresh-events-btn').addEventListener('click', loadEvents);
$('#refresh-shop-btn').addEventListener('click', loadShop);
$('#staff-search').addEventListener('input', renderStaff);
$('#staff-filter').addEventListener('change', renderStaff);
$$('.department-tab').forEach(button => button.addEventListener('click', () => {
  state.staffServerScope = normalizeServerScopeClient(button.dataset.serverScope);
  renderStaff();
}));
$('#add-user-btn').addEventListener('click', () => openUserDialog());
$('#manage-positions-btn').addEventListener('click', openPositionDialog);
$('#close-position-dialog').addEventListener('click', () => $('#position-dialog').close());
$('#position-form').addEventListener('submit', submitPosition);
$('#user-form').addEventListener('submit', submitUser);
$('#user-form').elements.role.addEventListener('change', event => {
  if (event.target.value === 'admin') $('#user-form').elements.accessLevel.value = '6';
});
$('#user-form').elements.approved.addEventListener('change', event => {
  if (event.target.checked && $('#user-form').elements.status.value !== 'Деактивирован') {
    $('#user-form').elements.status.value = 'Активен';
  }
});
$('#change-avatar-btn').addEventListener('click', () => openAvatarDialog());
$('#avatar-form').addEventListener('submit', submitAvatar);
$('#close-profile-dialog').addEventListener('click', () => $('#profile-dialog').close());
$('#discipline-form').addEventListener('submit', submitDiscipline);
$('#new-chat-btn').addEventListener('click', openChatDialog);
$('#chat-type').addEventListener('change', event => {
  $('#group-title-label').classList.toggle('hidden', event.target.value !== 'group');
  $$('#member-picker input').forEach(input => { input.checked = false; });
});
$('#member-picker').addEventListener('change', event => {
  if ($('#chat-type').value === 'direct' && event.target.checked) {
    $$('#member-picker input').forEach(input => { if (input !== event.target) input.checked = false; });
  }
});
$('#chat-form').addEventListener('submit', submitChat);
$('#message-form').addEventListener('submit', event => {
  event.preventDefault();
  const input = $('#message-input');
  const body = input.value.trim();
  if (!body || !state.activeConversationId) return;
  state.socket.emit('send_message', { conversationId: state.activeConversationId, body }, response => {
    if (response?.error) toast(response.error);
    else input.value = '';
  });
});
$('#message-input').addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    $('#message-form').requestSubmit();
  }
});
window.addEventListener('hashchange', () => {
  if (state.me) setView(location.hash.replace('#', '') || 'profile', false);
});

boot();

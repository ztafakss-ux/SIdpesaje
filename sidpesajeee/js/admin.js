// js/admin.js
// ─── Admin Panel — Unified Request Management ──────────────────────────

import {
    auth, db, googleProvider, signInWithPopup, signOut, onAuthStateChanged,
    collection, addDoc, getDocs, deleteDoc, doc, onSnapshot, query, orderBy, serverTimestamp
} from './firebase-config.js';

import {
    listenAllRequests, listenAgendaByDate,
    approveReschedule, rejectReschedule, adminMoveSchedule, cancelRequest, markCompleted,
    updateRequestStatus, isBusinessDay
} from './request-service.js';

import { sendMessage, listenMessages, markAsRead, listenUnreadCount } from './chat-service.js';

// ═══════════════════════════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════════════════════════
const ADMIN_EMAIL = 'pesaje.zonanorte@gmail.com';

const STATUS_LABELS = {
    pending:            'Pendiente',
    confirmed:          'Confirmado',
    reschedule_pending: 'Reagendamiento',
    cancelled:          'Cancelado',
    completed:          'Completado'
};

const TYPE_LABELS = {
    servicio:      'Servicio',
    reunion:       'Reunion',
    requerimiento: 'Requerimiento',
    message:       'Mensaje'
};

// ═══════════════════════════════════════════════════════════
// DOM REFS
// ═══════════════════════════════════════════════════════════
const loginScreen  = document.getElementById('loginScreen');
const dashboard    = document.getElementById('adminDashboard');
const loginBtn     = document.getElementById('adminLoginBtn');
const loginError   = document.getElementById('loginError');
const logoutBtn    = document.getElementById('adminLogoutBtn');
const adminPhoto   = document.getElementById('adminPhoto');
const adminName    = document.getElementById('adminName');

const tabs         = document.querySelectorAll('.admin-tab');
const tabContents  = {
    solicitudes: document.getElementById('tabSolicitudes'),
    agenda:      document.getElementById('tabAgenda'),
    catalogos:   document.getElementById('tabCatalogos')
};

const filterStatus  = document.getElementById('filterStatus');
const filterType    = document.getElementById('filterType');
const filterSubtype = document.getElementById('filterSubtype');
const requestListAdmin = document.getElementById('requestListAdmin');

const rescheduleNotif = document.getElementById('rescheduleNotification');
const rescheduleBadge = document.getElementById('rescheduleBadge');

// ═══════════════════════════════════════════════════════════
// STATE
// ═══════════════════════════════════════════════════════════
let currentUser       = null;
let unsubRequests     = null;
let unsubAdminChat    = null;
let allRequests       = [];
let moveTargetId      = null;
let cancelTargetId    = null;

// Unread badge listeners: Map<requestId, unsubscribeFn>
let unreadUnsubs      = new Map();

// Agenda week state
let agendaWeekStart   = getWeekStart(new Date());
let agendaDayUnsubs   = [];

// ═══════════════════════════════════════════════════════════
// AUTH
// ═══════════════════════════════════════════════════════════
onAuthStateChanged(auth, (user) => {
    if (user && user.email === ADMIN_EMAIL) {
        currentUser = user;
        loginScreen.style.display = 'none';
        dashboard.style.display  = 'block';
        adminPhoto.src = user.photoURL || '';
        adminName.textContent = user.displayName || 'Admin';
        initAdmin();
    } else {
        currentUser = null;
        loginScreen.style.display = 'flex';
        dashboard.style.display  = 'none';
        teardownListeners();
        if (user && user.email !== ADMIN_EMAIL) {
            loginError.textContent = 'Acceso denegado. Solo administradores.';
            loginError.style.display = 'block';
            signOut(auth);
        }
    }
});

loginBtn.addEventListener('click', async () => {
    loginError.style.display = 'none';
    try {
        await signInWithPopup(auth, googleProvider);
    } catch (err) {
        loginError.textContent = 'Error al iniciar sesión.';
        loginError.style.display = 'block';
    }
});

logoutBtn.addEventListener('click', () => signOut(auth));

function teardownListeners() {
    if (unsubRequests) { unsubRequests(); unsubRequests = null; }
    if (unsubAdminChat) { unsubAdminChat(); unsubAdminChat = null; }
    clearUnreadListeners();
    clearAgendaListeners();
    allRequests = [];
}

// ═══════════════════════════════════════════════════════════
// TABS
// ═══════════════════════════════════════════════════════════
tabs.forEach(tab => {
    tab.addEventListener('click', () => {
        tabs.forEach(t => t.classList.remove('admin-tab--active'));
        tab.classList.add('admin-tab--active');
        Object.values(tabContents).forEach(c => c.classList.remove('admin-tab-content--active'));
        tabContents[tab.dataset.tab].classList.add('admin-tab-content--active');

        if (tab.dataset.tab === 'agenda')   loadWeekAgenda();
        if (tab.dataset.tab === 'catalogos') loadCatalogs();
    });
});

// ═══════════════════════════════════════════════════════════
// INIT
// ═══════════════════════════════════════════════════════════
function initAdmin() {
    unsubRequests = listenAllRequests((requests) => {
        allRequests = requests;
        renderRequestList();
        updateRescheduleBadge();
    });

    filterStatus.addEventListener('change',  renderRequestList);
    filterType.addEventListener('change',    renderRequestList);
    filterSubtype.addEventListener('change', renderRequestList);

    // Move modal
    document.getElementById('closeMoveModal').addEventListener('click',    () => closeModal('moveModal'));
    document.getElementById('moveModalOverlay').addEventListener('click',  () => closeModal('moveModal'));
    document.getElementById('moveForm').addEventListener('submit', handleMoveSubmit);

    // Cancel modal
    document.getElementById('closeCancelModal').addEventListener('click',   () => closeModal('cancelModal'));
    document.getElementById('cancelModalOverlay').addEventListener('click', () => closeModal('cancelModal'));
    document.getElementById('cancelForm').addEventListener('submit', handleCancelSubmit);

    // Admin chat
    document.getElementById('closeAdminChat').addEventListener('click', closeAdminChat);
    document.getElementById('adminChatSendBtn').addEventListener('click', sendAdminChat);
    document.getElementById('adminChatInput').addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendAdminChat(); }
    });

    // Catalogs
    document.getElementById('addTecnicoBtn').addEventListener('click', addTecnico);
    document.getElementById('addTipoBtn').addEventListener('click', addTipo);

    // Agenda week nav
    document.getElementById('agendaWeekPrev').addEventListener('click', () => {
        agendaWeekStart.setDate(agendaWeekStart.getDate() - 7);
        loadWeekAgenda();
    });
    document.getElementById('agendaWeekNext').addEventListener('click', () => {
        agendaWeekStart.setDate(agendaWeekStart.getDate() + 7);
        loadWeekAgenda();
    });
    document.getElementById('agendaTodayBtn').addEventListener('click', () => {
        agendaWeekStart = getWeekStart(new Date());
        loadWeekAgenda();
    });

    // Escape
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeModal('moveModal');
            closeModal('cancelModal');
            closeAdminChat();
        }
    });
}

function closeModal(id) {
    document.getElementById(id).style.display = 'none';
}

// ═══════════════════════════════════════════════════════════
// RENDER REQUEST LIST
// ═══════════════════════════════════════════════════════════
function renderRequestList() {
    clearUnreadListeners();

    let filtered = [...allRequests];
    const st  = filterStatus.value;
    const tp  = filterType.value;
    const sub = filterSubtype.value;

    if (st  !== 'all') filtered = filtered.filter(r => r.status      === st);
    if (tp  !== 'all') filtered = filtered.filter(r => r.type        === tp);
    if (sub !== 'all') filtered = filtered.filter(r => r.serviceType === sub);

    if (filtered.length === 0) {
        requestListAdmin.innerHTML = '<div class="admin-empty">No hay solicitudes que coincidan con los filtros.</div>';
        return;
    }

    requestListAdmin.innerHTML = filtered.map(r => buildAdminRequestCard(r)).join('');
    attachAdminCardEvents();
    subscribeUnreadBadges(filtered);
}

function buildAdminRequestCard(r) {
    const st       = STATUS_LABELS[r.status] || r.status;
    const stCls    = r.status;
    const typeKey  = r.type === 'service' ? (r.serviceType || 'servicio') : 'message';
    const typeLabel = TYPE_LABELS[typeKey] || typeKey;
    const colorCls = `type--${typeKey}`;
    const dateStr  = r.date ? formatDateES(r.date) : '';
    const isReschedule = r.status === 'reschedule_pending';
    const isActive = r.status !== 'cancelled' && r.status !== 'completed';
    const createdStr = r.createdAt?.toDate
        ? r.createdAt.toDate().toLocaleDateString('es-CO', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
        : '';

    return `
        <div class="admin-request-card ${colorCls} ${isReschedule ? 'admin-request-card--reschedule' : ''}">
            <div class="admin-request-card__top">
                <div class="admin-request-card__left">
                    <span class="admin-request-type">${typeLabel}</span>
                    <h4 class="admin-request-client">${esc(r.clientName)}</h4>
                    <span class="admin-request-email">${esc(r.clientEmail || '')}</span>
                </div>
                <span class="admin-request-status admin-request-status--${stCls}">${st}</span>
            </div>
            <p class="admin-request-desc">${esc(r.description)}</p>
            ${r.date ? `<div class="admin-request-schedule">${dateStr}${r.time ? ' · ' + r.time : ''}</div>` : ''}
            ${isReschedule && r.rescheduleRequest ? `
                <div class="admin-reschedule-box">
                    <strong>Propuesta:</strong> ${formatDateES(r.rescheduleRequest.date)} a las ${r.rescheduleRequest.time}
                    ${r.rescheduleRequest.reason ? `<br><em>"${esc(r.rescheduleRequest.reason)}"</em>` : ''}
                </div>
            ` : ''}
            ${r.cancelNote ? `<div class="admin-cancel-note">Nota: ${esc(r.cancelNote)}</div>` : ''}
            <div class="admin-request-meta">${createdStr}</div>
            <div class="admin-request-actions">
                <button class="admin-action-btn admin-action-btn--chat" data-id="${r.id}" data-chatid="${r.chatId}" data-client="${esc(r.clientName)}">
                    Chat <span id="admin-unread-${r.id}" class="unread-badge" style="display:none;"></span>
                </button>
                ${isReschedule ? `
                    <button class="admin-action-btn admin-action-btn--approve" data-id="${r.id}">Aceptar</button>
                    <button class="admin-action-btn admin-action-btn--reject"  data-id="${r.id}">Rechazar</button>
                ` : ''}
                ${isActive && r.status === 'pending' ? `
                    <button class="admin-action-btn admin-action-btn--confirm" data-id="${r.id}">Confirmar</button>
                ` : ''}
                ${isActive && r.type === 'service' ? `
                    <button class="admin-action-btn admin-action-btn--move" data-id="${r.id}">Mover</button>
                ` : ''}
                ${isActive ? `
                    <button class="admin-action-btn admin-action-btn--cancel" data-id="${r.id}">Cancelar</button>
                ` : ''}
                ${r.status === 'confirmed' ? `
                    <button class="admin-action-btn admin-action-btn--complete" data-id="${r.id}">Completar</button>
                ` : ''}
            </div>
        </div>
    `;
}

function attachAdminCardEvents() {
    requestListAdmin.querySelectorAll('.admin-action-btn--chat').forEach(btn => {
        btn.addEventListener('click', () => openAdminChat(btn.dataset.id, btn.dataset.chatid, btn.dataset.client));
    });
    requestListAdmin.querySelectorAll('.admin-action-btn--approve').forEach(btn => {
        btn.addEventListener('click', async () => {
            try { await approveReschedule(btn.dataset.id); } catch (e) { alert(e.message); }
        });
    });
    requestListAdmin.querySelectorAll('.admin-action-btn--reject').forEach(btn => {
        btn.addEventListener('click', async () => {
            try { await rejectReschedule(btn.dataset.id); } catch (e) { alert(e.message); }
        });
    });
    requestListAdmin.querySelectorAll('.admin-action-btn--confirm').forEach(btn => {
        btn.addEventListener('click', async () => {
            try { await updateRequestStatus(btn.dataset.id, 'confirmed', currentUser.uid); } catch (e) { alert(e.message); }
        });
    });
    requestListAdmin.querySelectorAll('.admin-action-btn--move').forEach(btn => {
        btn.addEventListener('click', () => openMoveModal(btn.dataset.id));
    });
    requestListAdmin.querySelectorAll('.admin-action-btn--cancel').forEach(btn => {
        btn.addEventListener('click', () => openCancelModal(btn.dataset.id));
    });
    requestListAdmin.querySelectorAll('.admin-action-btn--complete').forEach(btn => {
        btn.addEventListener('click', async () => {
            try { await markCompleted(btn.dataset.id); } catch (e) { alert(e.message); }
        });
    });
}

// ═══════════════════════════════════════════════════════════
// REAL-TIME UNREAD BADGES
// ═══════════════════════════════════════════════════════════
function subscribeUnreadBadges(requests) {
    requests.forEach(r => {
        if (!r.chatId || !currentUser) return;
        const unsub = listenUnreadCount(r.chatId, currentUser.uid, (count) => {
            const badge = document.getElementById(`admin-unread-${r.id}`);
            if (!badge) return;
            if (count > 0) {
                badge.textContent = count;
                badge.style.display = 'inline-flex';
            } else {
                badge.style.display = 'none';
            }
        });
        unreadUnsubs.set(r.id, unsub);
    });
}

function clearUnreadListeners() {
    unreadUnsubs.forEach(u => u());
    unreadUnsubs.clear();
}

// ═══════════════════════════════════════════════════════════
// RESCHEDULE BADGE
// ═══════════════════════════════════════════════════════════
function updateRescheduleBadge() {
    const count = allRequests.filter(r => r.status === 'reschedule_pending').length;
    rescheduleNotif.style.display = count > 0 ? 'flex' : 'none';
    rescheduleBadge.textContent = count;
}

// ═══════════════════════════════════════════════════════════
// MOVE MODAL
// ═══════════════════════════════════════════════════════════
function openMoveModal(requestId) {
    moveTargetId = requestId;
    document.getElementById('moveDate').value = '';
    document.getElementById('moveTime').value = '';
    document.getElementById('moveError').style.display = 'none';
    document.getElementById('moveModal').style.display = 'flex';
}

async function handleMoveSubmit(e) {
    e.preventDefault();
    const date    = document.getElementById('moveDate').value;
    const time    = document.getElementById('moveTime').value;
    const errorEl = document.getElementById('moveError');
    if (!date || !time) { errorEl.textContent = 'Completa fecha y hora.'; errorEl.style.display = 'block'; return; }
    try {
        await adminMoveSchedule(moveTargetId, { date, time });
        closeModal('moveModal');
    } catch (err) {
        errorEl.textContent = err.message;
        errorEl.style.display = 'block';
    }
}

// ═══════════════════════════════════════════════════════════
// CANCEL MODAL
// ═══════════════════════════════════════════════════════════
function openCancelModal(requestId) {
    cancelTargetId = requestId;
    document.getElementById('cancelNote').value = '';
    document.getElementById('cancelModal').style.display = 'flex';
}

async function handleCancelSubmit(e) {
    e.preventDefault();
    const note = document.getElementById('cancelNote').value.trim();
    try {
        await cancelRequest(cancelTargetId, currentUser.uid, note);
        closeModal('cancelModal');
    } catch (err) {
        alert(err.message);
    }
}

// ═══════════════════════════════════════════════════════════
// ADMIN CHAT DRAWER
// ═══════════════════════════════════════════════════════════
function openAdminChat(requestId, chatId, clientName) {
    const drawer = document.getElementById('adminChatDrawer');
    drawer.style.display = 'flex';
    drawer.dataset.chatid    = chatId;
    drawer.dataset.requestid = requestId;
    document.getElementById('adminChatTitle').textContent = clientName;

    const msgContainer = document.getElementById('adminChatMessages');
    msgContainer.innerHTML = '<div class="chat-loading">Cargando...</div>';

    if (currentUser) markAsRead(chatId, currentUser.uid);
    if (unsubAdminChat) unsubAdminChat();

    unsubAdminChat = listenMessages(chatId, (messages) => {
        renderAdminChatMessages(messages, msgContainer);
        if (currentUser) markAsRead(chatId, currentUser.uid);
        const badge = document.getElementById(`admin-unread-${requestId}`);
        if (badge) badge.style.display = 'none';
    });

    document.getElementById('adminChatInput').focus();
}

function closeAdminChat() {
    document.getElementById('adminChatDrawer').style.display = 'none';
    if (unsubAdminChat) { unsubAdminChat(); unsubAdminChat = null; }
}

async function sendAdminChat() {
    const drawer  = document.getElementById('adminChatDrawer');
    const chatId  = drawer.dataset.chatid;
    const input   = document.getElementById('adminChatInput');
    const text    = input.value.trim();
    if (!text || !chatId || !currentUser) return;
    input.value = '';
    try {
        await sendMessage(chatId, { senderId: currentUser.uid, senderName: 'Admin SID Pesaje', text });
    } catch (err) {
        console.error(err);
    }
}

function renderAdminChatMessages(messages, container) {
    if (messages.length === 0) {
        container.innerHTML = '<div class="chat-empty">Sin mensajes. Inicia la conversacion.</div>';
        return;
    }
    container.innerHTML = messages.map(m => {
        const isMe  = m.senderId === currentUser?.uid;
        const time  = m.timestamp?.toDate
            ? m.timestamp.toDate().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })
            : '';
        return `
            <div class="chat-msg ${isMe ? 'chat-msg--me' : 'chat-msg--other'}">
                ${!isMe ? `<span class="chat-msg__sender">${esc(m.senderName)}</span>` : ''}
                <div class="chat-msg__bubble">${esc(m.text)}</div>
                <span class="chat-msg__time">${time}</span>
            </div>
        `;
    }).join('');
    container.scrollTop = container.scrollHeight;
}

// ═══════════════════════════════════════════════════════════
// AGENDA — WEEK CALENDAR
// ═══════════════════════════════════════════════════════════
function getWeekStart(date) {
    const d   = new Date(date);
    const day = d.getDay(); // 0=Sun
    const diff = day === 0 ? -6 : 1 - day;
    d.setDate(d.getDate() + diff);
    d.setHours(0, 0, 0, 0);
    return d;
}

function isToday(d) {
    const t = new Date();
    return d.getDate() === t.getDate()
        && d.getMonth() === t.getMonth()
        && d.getFullYear() === t.getFullYear();
}

function clearAgendaListeners() {
    agendaDayUnsubs.forEach(u => u());
    agendaDayUnsubs = [];
}

function loadWeekAgenda() {
    clearAgendaListeners();

    const days = Array.from({ length: 5 }, (_, i) => {
        const d = new Date(agendaWeekStart);
        d.setDate(d.getDate() + i);
        return d;
    });

    const first = days[0];
    const last  = days[4];
    document.getElementById('agendaWeekLabel').textContent =
        `${first.getDate()} — ${last.toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' })}`;

    const grid = document.getElementById('agendaGrid');
    grid.innerHTML = `
        <div class="agenda-week-grid-scroll">
            <div class="agenda-grid-header">
                ${days.map(d => `
                    <div class="agenda-day-hd ${isToday(d) ? 'agenda-day-hd--today' : ''}">
                        <span class="agenda-day-hd__name">${d.toLocaleDateString('es-CO', { weekday: 'short' })}</span>
                        <span class="agenda-day-hd__num">${d.getDate()}</span>
                    </div>
                `).join('')}
            </div>
            <div class="agenda-grid-body">
                ${days.map(d => {
                    const dateStr = d.toISOString().split('T')[0];
                    return `
                        <div class="agenda-day-col ${isToday(d) ? 'agenda-day-col--today' : ''}" data-date="${dateStr}">
                            <div class="agenda-day-slots" id="agenda-day-${dateStr}">
                                <div class="agenda-loading-day">...</div>
                            </div>
                        </div>
                    `;
                }).join('')}
            </div>
        </div>
    `;

    days.forEach(d => {
        const dateStr = d.toISOString().split('T')[0];
        const unsub   = listenAgendaByDate(dateStr, (requests) => renderDaySlots(dateStr, requests));
        agendaDayUnsubs.push(unsub);
    });
}

function renderDaySlots(dateStr, requests) {
    const container = document.getElementById(`agenda-day-${dateStr}`);
    if (!container) return;
    if (requests.length === 0) {
        container.innerHTML = '<div class="agenda-day-empty">Libre</div>';
        return;
    }
    container.innerHTML = requests.map(r => buildAgendaSlot(r)).join('');
    container.querySelectorAll('.agenda-slot__chat').forEach(btn => {
        btn.addEventListener('click', () => openAdminChat(btn.dataset.id, btn.dataset.chatid, btn.dataset.client));
    });
}

function buildAgendaSlot(r) {
    const typeLabel = TYPE_LABELS[r.serviceType] || 'Servicio';
    const typeCls   = `agenda-slot--${r.serviceType || 'servicio'}`;
    const statusLabel = STATUS_LABELS[r.status] || r.status;

    return `
        <div class="agenda-slot ${typeCls}">
            <div class="agenda-slot__time">${r.time || '--:--'}</div>
            <div class="agenda-slot__type">${typeLabel}</div>
            <div class="agenda-slot__client">${esc(r.clientName)}</div>
            <div class="agenda-slot__status">${statusLabel}</div>
            <button class="agenda-slot__chat"
                data-id="${r.id}"
                data-chatid="${r.chatId}"
                data-client="${esc(r.clientName)}">Chat</button>
        </div>
    `;
}

// ═══════════════════════════════════════════════════════════
// CATALOGS (legacy)
// ═══════════════════════════════════════════════════════════
function loadCatalogs() {
    const tQ = query(collection(db, 'tecnicos'), orderBy('nombre'));
    onSnapshot(tQ, (snap) => {
        const list = document.getElementById('tecnicosList');
        if (snap.empty) { list.innerHTML = '<div class="admin-empty">Sin tecnicos registrados.</div>'; return; }
        list.innerHTML = snap.docs.map(d => {
            const t = d.data();
            return `<div class="catalog-item">
                <span>${esc(t.nombre)}</span>
                <button class="catalog-del" data-col="tecnicos" data-id="${d.id}">Eliminar</button>
            </div>`;
        }).join('');
        list.querySelectorAll('.catalog-del').forEach(btn => {
            btn.addEventListener('click', () => deleteCatalogItem(btn.dataset.col, btn.dataset.id));
        });
    });

    const sQ = query(collection(db, 'tiposServicio'), orderBy('nombre'));
    onSnapshot(sQ, (snap) => {
        const list = document.getElementById('tiposList');
        if (snap.empty) { list.innerHTML = '<div class="admin-empty">Sin tipos registrados.</div>'; return; }
        list.innerHTML = snap.docs.map(d => {
            const t = d.data();
            return `<div class="catalog-item">
                <span>${esc(t.nombre)}</span>
                <button class="catalog-del" data-col="tiposServicio" data-id="${d.id}">Eliminar</button>
            </div>`;
        }).join('');
        list.querySelectorAll('.catalog-del').forEach(btn => {
            btn.addEventListener('click', () => deleteCatalogItem(btn.dataset.col, btn.dataset.id));
        });
    });
}

async function addTecnico() {
    const input = document.getElementById('tecnicoNombre');
    const name  = input.value.trim();
    if (!name) return;
    await addDoc(collection(db, 'tecnicos'), { nombre: name });
    input.value = '';
}

async function addTipo() {
    const input = document.getElementById('tipoNombre');
    const name  = input.value.trim();
    if (!name) return;
    await addDoc(collection(db, 'tiposServicio'), { nombre: name });
    input.value = '';
}

async function deleteCatalogItem(col, id) {
    if (!confirm('Confirmar eliminacion')) return;
    await deleteDoc(doc(db, col, id));
}

// ═══════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════
function esc(unsafe) {
    return (unsafe || '').toString()
        .replace(/&/g,  '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

function formatDateES(dateStr) {
    if (!dateStr) return '';
    const d = new Date(dateStr + 'T12:00:00');
    return d.toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });
}

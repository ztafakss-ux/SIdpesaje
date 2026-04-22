// js/client-panel.js — SPA Client Panel

import {
    auth, googleProvider, signInWithPopup, signOut, onAuthStateChanged
} from './firebase-config.js';

import { upsertCliente } from './services.js';
import {
    createRequest, requestReschedule, cancelRequest,
    listenClientRequests, listenAgendaByDate, isBusinessDay
} from './request-service.js';
import { sendMessage, listenMessages, markAsRead, listenUnreadCount } from './chat-service.js';

// ── Constants ──────────────────────────────────────────────────────────────────
const ADMIN_EMAIL = 'pesaje.zonanorte@gmail.com';
const DAY_NAMES   = ['Dom','Lun','Mar','Mie','Jue','Vie','Sab'];

// ── State ──────────────────────────────────────────────────────────────────────
let currentUser         = null;
let unsubRequests       = null;
let unsubChat           = null;
let allClientRequests   = [];
let activeChatRequestId = null;
let rescheduleTargetId  = null;
let unreadUnsubs        = new Map();
let agendaUnsubs        = [];
let agendaWeekOffset    = 0;

window.onerror = function(msg, url, line, col, error) {
    console.error("Error global:", msg);
    const app = document.getElementById("app-content");
    if (app) {
        app.innerHTML = "<div style='color:red;padding:2rem;text-align:center;'><h2>Error cargando la aplicación</h2><p>Por favor intente recargar.</p></div>";
    }
};

// ── Bootstrap ──────────────────────────────────────────────────────────────────

function initApp() {
    const app = document.getElementById("app-content");
    if (!app) {
        document.body.innerHTML = "<h2>Error crítico: contenedor no encontrado</h2>";
        console.error("No existe #app-content");
        return;
    }
    
    app.innerHTML = `
        <div class="auth-gate">
            <div class="auth-gate__header">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" style="opacity:.4;animation:spin 1s linear infinite">
                    <circle cx="12" cy="12" r="10" stroke="var(--primary)" stroke-width="2" stroke-dasharray="31" stroke-dashoffset="10"/>
                </svg>
                <p style="opacity:.5;font-size:.9rem;margin:0">Cargando...</p>
            </div>
        </div>`;
        
    if (!document.getElementById('_spinKeyframes')) {
        const s = document.createElement('style');
        s.id = '_spinKeyframes';
        s.textContent = '@keyframes spin{to{transform:rotate(360deg)}}';
        document.head.appendChild(s);
    }

    // Auth resolves and replaces the loading state
    onAuthStateChanged(auth, (user) => {
        const appContainer = document.getElementById("app-content");
        if (!appContainer) {
            console.error("No existe #app-content");
            return;
        }
        console.log("USER:", user);
        
        currentUser = user;
        if (!user) {
            renderLogin();
        } else {
            renderDashboard(user);
        }
    });
}

document.addEventListener("DOMContentLoaded", () => {
    initApp();
});

// ── Core ───────────────────────────────────────────────────────────────────────
function renderLogin() {
    try {
        teardown();
        const app = document.getElementById('app-content');
        if (!app) throw new Error("Contenedor #app-content no encontrado");

        document.body.classList.remove('saas-active');
        const wrapper = document.getElementById('contactFormWrapper');
        wrapper?.classList.remove('panel-active');

        app.innerHTML = loginHTML();
        bindLogin();
    } catch (error) {
        console.error("Error en renderLogin:", error);
    }
}

function renderDashboard(user) {
    try {
        teardown();
        const app = document.getElementById('app-content');
        if (!app) throw new Error("Contenedor #app-content no encontrado");

        document.body.classList.add('saas-active');
        const wrapper = document.getElementById('contactFormWrapper');
        wrapper?.classList.add('panel-active');

        if (user.email === 'pesaje.zonanorte@gmail.com') {
            app.innerHTML = adminHTML();
            bindAdmin();
        } else {
            app.innerHTML = solicitudesHTML();
            bindSolicitudes();
        }
    } catch (error) {
        console.error("Error en renderDashboard:", error);
        const app = document.getElementById("app-content");
        if (app) app.innerHTML = "<div style='color:red;'><h2>Error cargando la aplicación</h2><p>" + error.message + "</p></div>";
    }
}


function teardown() {
    if (unsubRequests) { unsubRequests(); unsubRequests = null; }
    if (unsubChat)     { unsubChat();     unsubChat     = null; }
    unreadUnsubs.forEach(u => u()); unreadUnsubs.clear();
    agendaUnsubs.forEach(u => u()); agendaUnsubs = [];
    allClientRequests   = [];
    activeChatRequestId = null;
}

// ══════════════════════════════════════════════════════════════════════════════
// VIEW: LOGIN
// ══════════════════════════════════════════════════════════════════════════════
function loginHTML() {
    return `
    <div class="auth-gate">
        <div class="auth-gate__header">
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" stroke="var(--primary)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
                <path d="M9 12l2 2 4-4" stroke="var(--primary)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
            <h3>Identificacion Segura</h3>
            <p>Identificate con tu cuenta de Google para enviar mensajes, agendar servicios y hacer seguimiento a tus solicitudes.</p>
        </div>
        <button type="button" id="googleLoginBtn" class="btn-apple-auth">
            ${googleSVG()} Continuar con Google
        </button>
    </div>`;
}

function bindLogin() {
    document.getElementById('googleLoginBtn').addEventListener('click', async () => {
        const btn = document.getElementById('googleLoginBtn');
        if (!btn) return;
        btn.disabled = true;
        btn.innerHTML = `<span style="opacity:.6">Conectando...</span>`;
        try {
            await signInWithPopup(auth, googleProvider);
        } catch (err) {
            console.error(err);
            const b = document.getElementById('googleLoginBtn');
            if (b) { b.disabled = false; b.innerHTML = `${googleSVG()} Continuar con Google`; }
        }
    });
}

// ══════════════════════════════════════════════════════════════════════════════
// VIEW: SOLICITUDES (client)
// ══════════════════════════════════════════════════════════════════════════════
function solicitudesHTML() {
    const photo = escapeHtml(currentUser?.photoURL || '');
    const name  = escapeHtml(currentUser?.displayName || 'Usuario');
    const email = escapeHtml(currentUser?.email || '');
    return `
    <div class="saas-dashboard">
        <aside class="saas-sidebar">
            <div class="saas-sidebar__header">
                <img src="logo.png" alt="SIDP" class="saas-sidebar__logo">
            </div>
            <div class="saas-sidebar__action">
                <button id="btnNuevaSolicitud" class="btn btn--primary btn--full">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                    Nueva Solicitud
                </button>
            </div>
            <nav class="saas-sidebar__nav">
                <button class="saas-nav-item active" data-tab="solicitudes">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/></svg>
                    Mis Solicitudes
                </button>
                <button class="saas-nav-item" data-tab="mensajes">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
                    Mensajes
                </button>
            </nav>
            <div class="saas-sidebar__footer">
                <div class="auth-user-bar">
                    <img src="${photo}" alt="" class="auth-user-bar__photo">
                    <div class="auth-user-bar__info">
                        <span class="auth-user-bar__name">${name}</span>
                        <span class="auth-user-bar__email">${email}</span>
                    </div>
                    <button id="googleLogoutBtn" class="auth-user-bar__logout" title="Cerrar sesion">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
                    </button>
                </div>
            </div>
        </aside>
        <main class="saas-main">
            <div id="tab-solicitudes" class="saas-tab-content" style="display:flex;flex-direction:column;">
                <div class="saas-header"><h3>Mis Solicitudes</h3></div>
                <div id="clientRequestList" class="client-request-list">
                    <div class="client-empty">Cargando...</div>
                </div>
            </div>
            <div id="tab-mensajes" class="saas-tab-content" style="display:none;flex-direction:column;">
                <div class="saas-header"><h3>Chat de Solicitud</h3></div>
                <div class="saas-chat-wrapper">
                    <div id="chatMessages" class="chat-drawer__messages">
                        <div class="chat-empty">Selecciona una solicitud para ver el chat.</div>
                    </div>
                    <div class="chat-drawer__input-area">
                        <input id="chatInput" type="text" class="chat-drawer__input" placeholder="Escribe aqui..." autocomplete="off">
                        <button id="chatSendBtn" class="chat-drawer__send" aria-label="Enviar">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"/></svg>
                        </button>
                    </div>
                </div>
            </div>
        </main>
    </div>`;
}

function bindSolicitudes() {
    if (!currentUser) return;
    upsertCliente(currentUser).catch(e => console.error('upsertCliente:', e));

    document.getElementById('googleLogoutBtn').addEventListener('click', () => signOut(auth));
    document.getElementById('btnNuevaSolicitud').addEventListener('click', openActionModal);

    document.querySelectorAll('.saas-nav-item').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.saas-nav-item').forEach(b => b.classList.remove('active'));
            document.querySelectorAll('.saas-tab-content').forEach(t => t.style.display = 'none');
            btn.classList.add('active');
            const tab = document.getElementById(`tab-${btn.dataset.tab}`);
            if (tab) tab.style.display = 'flex';
        });
    });

    document.getElementById('chatSendBtn').addEventListener('click', sendChatMessage);
    document.getElementById('chatInput').addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChatMessage(); }
    });

    unsubRequests = listenClientRequests(currentUser.email, (requests) => {
        allClientRequests = requests;
        renderRequestList();
    });
}

// ══════════════════════════════════════════════════════════════════════════════
// VIEW: ADMIN (Agenda inline)
// ══════════════════════════════════════════════════════════════════════════════
function adminHTML() {
    const photo     = escapeHtml(currentUser?.photoURL || '');
    const name      = escapeHtml(currentUser?.displayName || 'Admin');
    const days      = getWeekDays(agendaWeekOffset);
    const weekLabel = weekRangeLabel(days);

    return `
    <div class="saas-dashboard">
        <aside class="saas-sidebar">
            <div class="saas-sidebar__header">
                <img src="logo.png" alt="SIDP" class="saas-sidebar__logo">
            </div>
            <div class="saas-sidebar__action" style="margin-bottom:0.5rem;">
                <span style="font-size:.68rem;font-weight:700;letter-spacing:.1em;text-transform:uppercase;opacity:.4;display:block;text-align:center;">Administrador</span>
            </div>
            <nav class="saas-sidebar__nav">
                <a href="admin.html" class="saas-nav-item" style="text-decoration:none;">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
                    Panel Completo
                </a>
            </nav>
            <div class="saas-sidebar__footer">
                <div class="auth-user-bar">
                    <img src="${photo}" alt="" class="auth-user-bar__photo">
                    <div class="auth-user-bar__info">
                        <span class="auth-user-bar__name">${name}</span>
                        <span class="auth-user-bar__email" style="color:var(--primary);">Admin</span>
                    </div>
                    <button id="adminLogoutBtn" class="auth-user-bar__logout" title="Cerrar sesion">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
                    </button>
                </div>
            </div>
        </aside>
        <main class="saas-main">
            <div class="saas-tab-content" style="display:flex;flex-direction:column;flex:1;">
                <div class="saas-header saas-header--agenda">
                    <h3>Agenda</h3>
                    <div class="agenda-week-nav">
                        <button id="agendaPrev" class="btn-icon">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg>
                        </button>
                        <span id="agendaWeekLabel" class="agenda-week-label">${weekLabel}</span>
                        <button id="agendaNext" class="btn-icon">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg>
                        </button>
                        <button id="agendaToday" class="btn-icon" style="font-size:.75rem;padding:4px 10px;border-radius:6px;">Hoy</button>
                    </div>
                </div>
                <div id="agendaGrid" class="agenda-grid">
                    ${days.map(d => `
                    <div class="agenda-col">
                        <div class="agenda-col__head">
                            <div class="agenda-col__day">${DAY_NAMES[d.getDay()]}</div>
                            <div class="agenda-col__date">${d.getDate()}</div>
                        </div>
                        <div class="agenda-col__body" id="agendaDay-${toDateStr(d)}">
                            <div class="agenda-slot-empty">Sin citas</div>
                        </div>
                    </div>`).join('')}
                </div>
            </div>
        </main>
    </div>`;
}

function bindAdmin() {
    document.getElementById('adminLogoutBtn').addEventListener('click', () => signOut(auth));

    document.getElementById('agendaPrev').addEventListener('click', () => { agendaWeekOffset--; refreshAgenda(); });
    document.getElementById('agendaNext').addEventListener('click', () => { agendaWeekOffset++; refreshAgenda(); });
    document.getElementById('agendaToday').addEventListener('click', () => { agendaWeekOffset = 0; refreshAgenda(); });

    loadAgendaListeners();
}

function refreshAgenda() {
    agendaUnsubs.forEach(u => u()); agendaUnsubs = [];
    const days = getWeekDays(agendaWeekOffset);
    document.getElementById('agendaWeekLabel').textContent = weekRangeLabel(days);
    document.getElementById('agendaGrid').innerHTML = days.map(d => `
        <div class="agenda-col">
            <div class="agenda-col__head">
                <div class="agenda-col__day">${DAY_NAMES[d.getDay()]}</div>
                <div class="agenda-col__date">${d.getDate()}</div>
            </div>
            <div class="agenda-col__body" id="agendaDay-${toDateStr(d)}">
                <div class="agenda-slot-empty">Sin citas</div>
            </div>
        </div>`).join('');
    loadAgendaListeners();
}

function loadAgendaListeners() {
    const days = getWeekDays(agendaWeekOffset);
    days.forEach(d => {
        const ds  = toDateStr(d);
        const el  = document.getElementById(`agendaDay-${ds}`);
        if (!el) return;
        const unsub = listenAgendaByDate(ds, (requests) => renderAgendaDay(el, requests));
        agendaUnsubs.push(unsub);
    });
}

function renderAgendaDay(container, requests) {
    if (!container) return;
    const STATUS_COLORS = {
        pending:            '#F59E0B',
        confirmed:          '#10B981',
        completed:          '#6B7280',
        reschedule_pending: '#3B82F6',
        cancelled:          '#EF4444'
    };
    if (!requests.length) {
        container.innerHTML = '<div class="agenda-slot-empty">Sin citas</div>';
        return;
    }
    container.innerHTML = requests.map(r => `
        <div class="agenda-slot" style="border-left-color:${STATUS_COLORS[r.status] || '#6B7280'}">
            ${r.time ? `<span class="agenda-slot__time">${r.time}</span>` : ''}
            <span class="agenda-slot__name">${escapeHtml(r.clientName || r.clientEmail)}</span>
            <span class="agenda-slot__type">${escapeHtml(r.serviceType || 'Servicio')}</span>
            <p class="agenda-slot__desc">${escapeHtml(r.description || '')}</p>
        </div>`).join('');
}

// ══════════════════════════════════════════════════════════════════════════════
// REQUEST LIST
// ══════════════════════════════════════════════════════════════════════════════
function renderRequestList() {
    clearUnreadListeners();
    const listEl = document.getElementById('clientRequestList');
    if (!listEl) return;

    if (!allClientRequests.length) {
        listEl.innerHTML = '<div class="client-empty">Sin solicitudes. Usa "Nueva Solicitud" para empezar.</div>';
        return;
    }

    listEl.innerHTML = allClientRequests.map(r => buildRequestCard(r)).join('');

    listEl.querySelectorAll('.btn-chat-open').forEach(btn =>
        btn.addEventListener('click', () => openChatTab(btn.dataset.id, btn.dataset.chatid)));
    listEl.querySelectorAll('.btn-reschedule').forEach(btn =>
        btn.addEventListener('click', () => openRescheduleModal(btn.dataset.id)));
    listEl.querySelectorAll('.btn-client-cancel').forEach(btn =>
        btn.addEventListener('click', () => handleClientCancel(btn.dataset.id)));

    subscribeUnreadBadges(allClientRequests);
}

function buildRequestCard(r) {
    const STATUS_MAP = {
        pending:            { label: 'Pendiente',      cls: 'pending'    },
        confirmed:          { label: 'Confirmado',     cls: 'confirmed'  },
        reschedule_pending: { label: 'Reagendamiento', cls: 'reschedule' },
        cancelled:          { label: 'Cancelado',      cls: 'cancelled'  },
        completed:          { label: 'Completado',     cls: 'completed'  }
    };
    const TYPE_LABEL = {
        message:       'Mensaje',
        servicio:      'Servicio Tecnico',
        reunion:       'Reunion',
        requerimiento: 'Requerimiento'
    };

    const st       = STATUS_MAP[r.status] || STATUS_MAP.pending;
    const typeKey  = r.type === 'service' ? (r.serviceType || 'servicio') : 'message';
    const typeLabel = TYPE_LABEL[typeKey] || 'Solicitud';
    const dateStr  = r.date ? formatDateES(r.date) : '';
    const created  = r.createdAt?.toDate?.()?.toLocaleDateString('es-CO', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) || '';

    const canReschedule = r.type === 'service' && !['cancelled','completed','reschedule_pending'].includes(r.status);
    const canCancel     = !['cancelled','completed'].includes(r.status);

    return `
    <div class="client-request-card client-request-card--${typeKey}">
        <div class="client-request-card__header">
            <span class="client-request-type">${typeLabel}</span>
            <span class="client-request-status client-request-status--${st.cls}">${st.label}</span>
        </div>
        ${r.type === 'service' && r.date ? `<div class="client-request-card__schedule">${dateStr}${r.time ? ' · ' + r.time : ''}</div>` : ''}
        <p class="client-request-card__desc">${escapeHtml(r.description)}</p>
        ${r.rescheduleRequest ? `<div class="client-request-card__reschedule">Propuesta: ${formatDateES(r.rescheduleRequest.date)} a las ${r.rescheduleRequest.time}${r.rescheduleRequest.reason ? ` — "${escapeHtml(r.rescheduleRequest.reason)}"` : ''}</div>` : ''}
        ${r.cancelNote ? `<div class="client-request-card__cancel-note">Nota: ${escapeHtml(r.cancelNote)}</div>` : ''}
        <div class="client-request-card__meta">${created}</div>
        <div class="client-request-card__actions">
            <button class="admin-action-btn admin-action-btn--chat btn-chat-open" data-id="${r.id}" data-chatid="${r.chatId}">
                Chat <span id="unread-${r.id}" class="unread-badge" style="display:none;"></span>
            </button>
            ${canReschedule ? `<button class="admin-action-btn btn-reschedule" data-id="${r.id}">Reagendar</button>` : ''}
            ${canCancel ? `<button class="admin-action-btn admin-action-btn--cancel btn-client-cancel" data-id="${r.id}">Cancelar</button>` : ''}
        </div>
    </div>`;
}

function subscribeUnreadBadges(requests) {
    requests.forEach(r => {
        if (!r.chatId || !currentUser) return;
        const unsub = listenUnreadCount(r.chatId, currentUser.uid, (count) => {
            const badge = document.getElementById(`unread-${r.id}`);
            if (!badge) return;
            badge.textContent   = count;
            badge.style.display = count > 0 ? 'inline-flex' : 'none';
        });
        unreadUnsubs.set(r.id, unsub);
    });
}

function clearUnreadListeners() {
    unreadUnsubs.forEach(u => u()); unreadUnsubs.clear();
}

// ══════════════════════════════════════════════════════════════════════════════
// ACTION MODAL — static HTML, bind once at module load
// ══════════════════════════════════════════════════════════════════════════════
function openActionModal() {
    console.log("Opening Action Modal");
    const modal = document.getElementById('actionModal');
    if (modal) modal.style.display = 'flex';
    
    const selector = document.getElementById('actionSelector');
    if (selector) selector.style.display = 'block';
    
    const msgContainer = document.getElementById('messageFormContainer');
    if (msgContainer) msgContainer.style.display = 'none';
    
    const svcContainer = document.getElementById('serviceFormContainer');
    if (svcContainer) svcContainer.style.display = 'none';
    
    const title = document.getElementById('actionModalTitle');
    if (title) title.textContent = 'Nueva Solicitud';
}
function closeActionModal() {
    document.getElementById('actionModal').style.display = 'none';
}
function openRescheduleModal(requestId) {
    rescheduleTargetId = requestId;
    document.getElementById('rescDate').value  = '';
    document.getElementById('rescTime').value  = '';
    document.getElementById('rescReason').value = '';
    document.getElementById('rescheduleError').style.display = 'none';
    document.getElementById('rescheduleModal').style.display = 'flex';
}
function closeRescheduleModal() {
    document.getElementById('rescheduleModal').style.display = 'none';
}

function $id(id) { return document.getElementById(id); }
function $on(id, ev, fn) { const el = $id(id); if (el) el.addEventListener(ev, fn); }

$on('closeActionModal',    'click', closeActionModal);
$on('actionModalOverlay',  'click', closeActionModal);
$on('closeRescheduleModal','click', closeRescheduleModal);
$on('rescheduleModalOverlay','click', closeRescheduleModal);

$on('btnSelectMessage', 'click', () => {
    $id('actionSelector').style.display       = 'none';
    $id('messageFormContainer').style.display = 'block';
    $id('actionModalTitle').textContent       = 'Enviar Mensaje';
    $id('msgDescription').value = '';
    $id('msgDescription').focus();
});

$on('btnSelectService', 'click', () => {
    $id('actionSelector').style.display       = 'none';
    $id('serviceFormContainer').style.display = 'block';
    $id('actionModalTitle').textContent       = 'Agendar Servicio';
    ['svcDate','svcTime','svcDescription'].forEach(id => { const el = $id(id); if (el) el.value = ''; });
    const t = $id('svcType'); if (t) t.value = 'servicio';
    const e = $id('serviceError'); if (e) e.style.display = 'none';
});

document.querySelectorAll('.btn-back').forEach(btn => {
    btn.addEventListener('click', (e) => {
        e.preventDefault();
        $id('messageFormContainer').style.display = 'none';
        $id('serviceFormContainer').style.display = 'none';
        $id('actionSelector').style.display       = 'block';
        $id('actionModalTitle').textContent       = 'Nueva Solicitud';
    });
});

// Since the new specific buttons in index.html didn't include the .btn-back class internally, let's append back buttons automatically if they don't exist
function ensureBackButtons() {
    ['messageForm', 'serviceForm'].forEach(formId => {
        const form = $id(formId);
        if (form && !form.querySelector('.btn-back-injected')) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn btn--outline btn--full btn-back-injected';
            btn.style.marginTop = '0.5rem';
            btn.textContent = '← Volver al Selector';
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                $id('messageFormContainer').style.display = 'none';
                $id('serviceFormContainer').style.display = 'none';
                $id('actionSelector').style.display       = 'block';
                $id('actionModalTitle').textContent       = 'Nueva Solicitud';
            });
            form.appendChild(btn);
        }
    });
}
ensureBackButtons();

$on('messageForm', 'submit', async (e) => {
    e.preventDefault();
    if (!currentUser) return;
    const desc = $id('msgDescription').value.trim();
    if (!desc) return;
    const btn = $id('submitMessageBtn2');
    btn.disabled = true; btn.textContent = 'Enviando...';
    try {
        await createRequest({
            type: 'message', clientId: currentUser.uid,
            clientName: currentUser.displayName || 'Usuario',
            clientEmail: currentUser.email, description: desc, createdBy: currentUser.uid
        });
        closeActionModal();
    } catch (err) { alert(err.message); }
    finally { btn.disabled = false; btn.textContent = 'Enviar'; }
});

$on('svcDate', 'input', (e) => {
    const err = $id('serviceError');
    if (!err) return;
    if (e.target.value && !isBusinessDay(e.target.value)) {
        err.textContent = 'Solo dias habiles (lunes a viernes).'; err.style.display = 'block';
    } else { err.style.display = 'none'; }
});

$on('serviceForm', 'submit', async (e) => {
    e.preventDefault();
    if (!currentUser) return;
    const err  = $id('serviceError');
    const date = $id('svcDate').value;
    const time = $id('svcTime').value;
    const type = $id('svcType').value;
    const desc = $id('svcDescription').value.trim();
    if (!date || !time || !desc) { err.textContent = 'Completa todos los campos.'; err.style.display = 'block'; return; }
    if (!isBusinessDay(date)) { err.textContent = 'Solo dias habiles.'; err.style.display = 'block'; return; }
    const btn = $id('submitServiceBtn');
    btn.disabled = true; btn.textContent = 'Agendando...';
    try {
        await createRequest({
            type: 'service', serviceType: type, clientId: currentUser.uid,
            clientName: currentUser.displayName || 'Usuario',
            clientEmail: currentUser.email, date, time, description: desc, createdBy: currentUser.uid
        });
        closeActionModal();
    } catch (err2) { err.textContent = err2.message; err.style.display = 'block'; }
    finally { btn.disabled = false; btn.textContent = 'Agendar'; }
});

$on('rescheduleForm', 'submit', async (e) => {
    e.preventDefault();
    if (!currentUser || !rescheduleTargetId) return;
    const err    = $id('rescheduleError');
    const date   = $id('rescDate').value;
    const time   = $id('rescTime').value;
    const reason = $id('rescReason').value.trim();
    if (!date || !time) { err.textContent = 'Completa fecha y hora.'; err.style.display = 'block'; return; }
    const btn = $id('submitRescheduleBtn');
    btn.disabled = true; btn.textContent = 'Solicitando...';
    try {
        await requestReschedule(rescheduleTargetId, { date, time, reason }, currentUser.uid);
        closeRescheduleModal();
    } catch (err2) { err.textContent = err2.message; err.style.display = 'block'; }
    finally { btn.disabled = false; btn.textContent = 'Solicitar Reagendamiento'; }
});

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeActionModal(); closeRescheduleModal(); }
});

// ══════════════════════════════════════════════════════════════════════════════
// CHAT
// ══════════════════════════════════════════════════════════════════════════════
function openChatTab(requestId, chatId) {
    activeChatRequestId = requestId;

    document.querySelectorAll('.saas-nav-item').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.saas-tab-content').forEach(t => t.style.display = 'none');
    const mensajesBtn = document.querySelector('.saas-nav-item[data-tab="mensajes"]');
    if (mensajesBtn) mensajesBtn.classList.add('active');
    const mensajesTab = document.getElementById('tab-mensajes');
    if (mensajesTab) mensajesTab.style.display = 'flex';

    const chatWrapper = document.querySelector('.saas-chat-wrapper');
    if (chatWrapper) chatWrapper.dataset.chatid = chatId;

    const messagesEl = document.getElementById('chatMessages');
    if (messagesEl) messagesEl.innerHTML = '<div class="chat-loading">Cargando chat...</div>';

    if (currentUser) markAsRead(chatId, currentUser.uid);
    if (unsubChat) unsubChat();
    unsubChat = listenMessages(chatId, (msgs) => {
        const el = document.getElementById('chatMessages');
        if (el) renderChatMessages(msgs, el);
        if (currentUser) markAsRead(chatId, currentUser.uid);
        const badge = document.getElementById(`unread-${requestId}`);
        if (badge) badge.style.display = 'none';
    });

    const input = document.getElementById('chatInput');
    if (input) input.focus();
}

async function sendChatMessage() {
    const chatWrapper = document.querySelector('.saas-chat-wrapper');
    const chatId      = chatWrapper?.dataset.chatid;
    const inputEl     = document.getElementById('chatInput');
    const text        = inputEl?.value.trim();
    if (!text || !chatId || !currentUser) return;
    inputEl.value = '';
    try {
        await sendMessage(chatId, {
            senderId: currentUser.uid, senderName: currentUser.displayName || 'Usuario', text
        });
    } catch (err) { console.error('sendMessage:', err); }
}

function renderChatMessages(messages, container) {
    if (!messages.length) {
        container.innerHTML = '<div class="chat-empty">Sin mensajes. Escribe el primero.</div>';
        return;
    }
    container.innerHTML = messages.map(m => {
        const isMe = m.senderId === currentUser?.uid;
        const time = m.timestamp?.toDate?.()?.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }) || '';
        return `
        <div class="chat-msg ${isMe ? 'chat-msg--me' : 'chat-msg--other'}">
            ${!isMe ? `<span class="chat-msg__sender">${escapeHtml(m.senderName)}</span>` : ''}
            <div class="chat-msg__bubble">${escapeHtml(m.text)}</div>
            <span class="chat-msg__time">${time}</span>
        </div>`;
    }).join('');
    container.scrollTop = container.scrollHeight;
}

async function handleClientCancel(requestId) {
    if (!confirm('Confirmar cancelacion de esta solicitud')) return;
    try { await cancelRequest(requestId, currentUser.uid); }
    catch (err) { alert(err.message); }
}

// ══════════════════════════════════════════════════════════════════════════════
// HELPERS
// ══════════════════════════════════════════════════════════════════════════════
function getWeekDays(offset = 0) {
    const now    = new Date();
    const day    = now.getDay();
    const monday = new Date(now);
    monday.setDate(now.getDate() - (day === 0 ? 6 : day - 1) + offset * 7);
    return [0,1,2,3,4].map(i => { const d = new Date(monday); d.setDate(monday.getDate() + i); return d; });
}

function toDateStr(d) {
    return d.toISOString().slice(0, 10);
}

function weekRangeLabel(days) {
    const opts = { day: 'numeric', month: 'short' };
    return `${days[0].toLocaleDateString('es-CO', opts)} – ${days[4].toLocaleDateString('es-CO', opts)}`;
}

function googleSVG() {
    return `<svg width="20" height="20" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg>`;
}

function escapeHtml(unsafe) {
    return (unsafe || '').toString()
        .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
        .replace(/"/g,'&quot;').replace(/'/g,'&#039;');
}

function formatDateES(dateStr) {
    if (!dateStr) return '';
    const d = new Date(dateStr + 'T12:00:00');
    return d.toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });
}

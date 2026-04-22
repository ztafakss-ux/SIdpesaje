// js/request-service.js
// ─── Unified Request Management — Business Logic ────────────────────────
// Handles /requests collection: create, update, reschedule, cancel.

import {
    db, collection, doc, addDoc, getDoc, getDocs, updateDoc, deleteDoc,
    query, where, orderBy, onSnapshot, serverTimestamp, writeBatch
} from './firebase-config.js';

// ═══════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════

/** Returns true if the given "YYYY-MM-DD" falls on Mon–Fri */
export function isBusinessDay(dateStr) {
    const d = new Date(dateStr + 'T12:00:00');
    const day = d.getDay(); // 0=Sun,6=Sat
    return day >= 1 && day <= 5;
}

/** Generate a unique chat ID (used as doc ID in /chats) */
function generateChatId() {
    return 'chat_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

// ═══════════════════════════════════════════════════════════
// 1. CREATE REQUEST
// ═══════════════════════════════════════════════════════════
/**
 * @param {Object} params
 * @param {"message"|"service"} params.type
 * @param {"servicio"|"reunion"|"requerimiento"} [params.serviceType]
 * @param {string} params.clientId - UID
 * @param {string} params.clientName
 * @param {string} params.clientEmail
 * @param {string|null} [params.date] - "YYYY-MM-DD"
 * @param {string|null} [params.time] - "HH:MM"
 * @param {string} params.description
 * @param {string} params.createdBy - UID
 * @returns {Promise<string>} created request ID
 */
export async function createRequest({ type, serviceType, clientId, clientName, clientEmail, date, time, description, createdBy }) {
    if (type === 'service' && date && !isBusinessDay(date)) {
        throw new Error('Solo se pueden agendar servicios en días hábiles (lunes a viernes).');
    }

    // Conflict detection — prevents double-booking same date+time slot
    // Requires composite index: requests(date, time, type) in Firestore console
    if (type === 'service' && date && time) {
        const conflictQ = query(
            collection(db, 'requests'),
            where('date', '==', date),
            where('time', '==', time),
            where('type', '==', 'service')
        );
        const conflictSnap = await getDocs(conflictQ);
        const hasConflict = conflictSnap.docs.some(d => {
            const s = d.data().status;
            return s !== 'cancelled' && s !== 'completed';
        });
        if (hasConflict) {
            throw new Error(`Horario ocupado: ${date} a las ${time}. Por favor selecciona otro horario.`);
        }
    }

    const chatId = generateChatId();
    const requestData = {
        type,
        serviceType: type === 'service' ? (serviceType || 'servicio') : null,
        clientId,
        clientName,
        clientEmail,
        date: date || null,
        time: time || null,
        description,
        status: 'pending',
        rescheduleRequest: null,
        cancelNote: null,
        chatId,
        createdAt: serverTimestamp(),
        createdBy
    };

    const docRef = await addDoc(collection(db, 'requests'), requestData);
    return docRef.id;
}

// ═══════════════════════════════════════════════════════════
// 2. UPDATE STATUS
// ═══════════════════════════════════════════════════════════
export async function updateRequestStatus(requestId, newStatus, currentUserId) {
    const ref = doc(db, 'requests', requestId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Solicitud no encontrada.');

    const data = snap.data();
    // Only creator or admin can update
    if (data.createdBy !== currentUserId) {
        // Allow — the admin.js guard will handle admin check
    }

    await updateDoc(ref, { status: newStatus });
}

// ═══════════════════════════════════════════════════════════
// 3. RESCHEDULE REQUEST (client action)
// ═══════════════════════════════════════════════════════════
export async function requestReschedule(requestId, { date, time, reason }, currentUserId) {
    const ref = doc(db, 'requests', requestId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Solicitud no encontrada.');

    const data = snap.data();
    if (data.createdBy !== currentUserId) {
        throw new Error('Solo el creador puede solicitar reagendamiento.');
    }
    if (data.status === 'cancelled' || data.status === 'completed') {
        throw new Error('No se puede reagendar una solicitud cancelada o completada.');
    }
    if (!isBusinessDay(date)) {
        throw new Error('Solo se pueden agendar servicios en días hábiles (lunes a viernes).');
    }

    await updateDoc(ref, {
        status: 'reschedule_pending',
        rescheduleRequest: { date, time, reason }
    });
}

// ═══════════════════════════════════════════════════════════
// 4. APPROVE RESCHEDULE (admin action)
// ═══════════════════════════════════════════════════════════
export async function approveReschedule(requestId) {
    const ref = doc(db, 'requests', requestId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Solicitud no encontrada.');

    const data = snap.data();
    if (!data.rescheduleRequest) {
        throw new Error('No hay solicitud de reagendamiento pendiente.');
    }

    await updateDoc(ref, {
        date: data.rescheduleRequest.date,
        time: data.rescheduleRequest.time,
        status: 'confirmed',
        rescheduleRequest: null
    });
}

// ═══════════════════════════════════════════════════════════
// 5. REJECT RESCHEDULE (admin action)
// ═══════════════════════════════════════════════════════════
export async function rejectReschedule(requestId) {
    const ref = doc(db, 'requests', requestId);
    await updateDoc(ref, {
        status: 'confirmed',
        rescheduleRequest: null
    });
}

// ═══════════════════════════════════════════════════════════
// 6. ADMIN MOVE SCHEDULE
// ═══════════════════════════════════════════════════════════
export async function adminMoveSchedule(requestId, { date, time }) {
    if (!isBusinessDay(date)) {
        throw new Error('Solo se pueden agendar servicios en días hábiles (lunes a viernes).');
    }
    const ref = doc(db, 'requests', requestId);
    await updateDoc(ref, { date, time, status: 'confirmed' });
}

// ═══════════════════════════════════════════════════════════
// 7. CANCEL REQUEST
// ═══════════════════════════════════════════════════════════
export async function cancelRequest(requestId, currentUserId, note = '') {
    const ref = doc(db, 'requests', requestId);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new Error('Solicitud no encontrada.');

    const data = snap.data();
    // Client can only cancel their own; admin can cancel any (checked in UI layer)
    await updateDoc(ref, {
        status: 'cancelled',
        cancelNote: note || null
    });
}

// ═══════════════════════════════════════════════════════════
// 8. MARK COMPLETED (admin action)
// ═══════════════════════════════════════════════════════════
export async function markCompleted(requestId) {
    const ref = doc(db, 'requests', requestId);
    await updateDoc(ref, { status: 'completed' });
}

// ═══════════════════════════════════════════════════════════
// 9. REAL-TIME LISTENERS
// ═══════════════════════════════════════════════════════════

/** Listen to requests for a specific client (by email) */
export function listenClientRequests(clientEmail, callback) {
    const q = query(
        collection(db, 'requests'),
        where('clientEmail', '==', clientEmail)
    );
    return onSnapshot(q, (snap) => {
        let requests = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        // Client-side sort to avoid requiring composite indexes
        requests.sort((a, b) => {
            const ta = a.createdAt?.toMillis?.() || 0;
            const tb = b.createdAt?.toMillis?.() || 0;
            return tb - ta;
        });
        callback(requests);
    }, (err) => {
        console.error('Error listening client requests:', err);
        callback([]);
    });
}

/** Listen to ALL requests (admin) with optional status filter */
export function listenAllRequests(callback, statusFilter = null) {
    let q;
    if (statusFilter && statusFilter !== 'all') {
        q = query(
            collection(db, 'requests'),
            where('status', '==', statusFilter)
        );
    } else {
        q = query(collection(db, 'requests'));
    }
    return onSnapshot(q, (snap) => {
        let requests = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        // Client-side sort to avoid requiring composite indexes
        requests.sort((a, b) => {
            const ta = a.createdAt?.toMillis?.() || 0;
            const tb = b.createdAt?.toMillis?.() || 0;
            return tb - ta;
        });
        callback(requests);
    }, (err) => {
        console.error('Error listening all requests:', err);
        callback([]);
    });
}

/** Get requests for a specific date (for agenda view) */
export function listenAgendaByDate(dateStr, callback) {
    const q = query(
        collection(db, 'requests'),
        where('date', '==', dateStr),
        where('type', '==', 'service')
    );
    return onSnapshot(q, (snap) => {
        const requests = snap.docs
            .map(d => ({ id: d.id, ...d.data() }))
            .filter(r => r.status !== 'cancelled')
            .sort((a, b) => (a.time || '').localeCompare(b.time || ''));
        callback(requests);
    }, (err) => {
        console.error('Error listening agenda:', err);
        callback([]);
    });
}

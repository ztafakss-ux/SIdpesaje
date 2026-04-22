// js/services.js
// ─── Business Logic — Technical Services Management ───────────────────────
// Pure Firestore logic, no UI dependency.

import {
    db,
    collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, writeBatch,
    deleteDoc, query, where, serverTimestamp, Timestamp
} from './firebase-config.js';

// ═══════════════════════════════════════════════════════════
// 1. UPSERT CLIENT
//    Auto-registers or updates a client on first contact message.
// ═══════════════════════════════════════════════════════════
/**
 * @param {Object} user - Firebase Auth user object
 * @param {string|null} telefono - Optional phone number from form
 */
export async function upsertCliente(user, telefono = null) {
    if (!user || !user.uid) return;
    // Doc ID = UID — matches firestore.rules (avoids email-encoding mismatch)
    const clienteRef = doc(db, 'clientes', user.uid);

    const existing = await getDoc(clienteRef);
    const now = serverTimestamp();

    if (!existing.exists()) {
        await setDoc(clienteRef, {
            nombre: user.displayName || 'Sin nombre',
            email: user.email,
            foto: user.photoURL || '',
            telefono: telefono || '',
            uid: user.uid,
            creadoEn: now,
            actualizadoEn: now
        });
    } else {
        const updates = { actualizadoEn: now };
        if (user.displayName) updates.nombre = user.displayName;
        if (user.photoURL) updates.foto = user.photoURL;
        if (telefono) updates.telefono = telefono;
        await updateDoc(clienteRef, updates);
    }
}

// ═══════════════════════════════════════════════════════════
// 2. CONFLICT VALIDATION
//    Returns true if the technician already has a booking at that slot.
// ═══════════════════════════════════════════════════════════
/**
 * @param {string} tecnicoId
 * @param {string} fecha - ISO date string "YYYY-MM-DD"
 * @param {string} hora - "HH:MM"
 * @returns {Promise<boolean>} - true if conflict exists
 */
export async function checkConflicto(tecnicoId, fecha, hora) {
    const agendaRef = collection(db, 'agenda', tecnicoId, fecha);
    const q = query(agendaRef, where('hora', '==', hora), where('estado', '!=', 'cancelled'));
    const snap = await getDocs(q);
    return !snap.empty;
}

// ═══════════════════════════════════════════════════════════
// 3. CONVERT REQUEST → SERVICE
//    Atomic batch: creates /servicios record, /agenda entry,
//    updates the original solicitud status.
// ═══════════════════════════════════════════════════════════
/**
 * @param {Object} params
 * @param {string} params.solicitudId - mensajes_contacto doc ID
 * @param {string} params.solicitudData - full solicitud data object
 * @param {string} params.tecnicoId
 * @param {string} params.tecnicoNombre
 * @param {string} params.tipoServicio
 * @param {string} params.fecha - "YYYY-MM-DD"
 * @param {string} params.hora - "HH:MM"
 * @param {string} params.creadoPor - current user UID
 * @returns {Promise<string>} - created servicio ID
 */
export async function convertirSolicitud({ solicitudId, solicitudData, tecnicoId, tecnicoNombre, tipoServicio, fecha, hora, creadoPor }) {
    // Pre-flight conflict check
    const hayConflicto = await checkConflicto(tecnicoId, fecha, hora);
    if (hayConflicto) {
        throw new Error(`El técnico ${tecnicoNombre} ya tiene un servicio programado el ${fecha} a las ${hora}.`);
    }

    const batch = writeBatch(db);

    // Create service record
    const servicioRef = doc(collection(db, 'servicios'));
    const servicioData = {
        solicitudId,
        clienteEmail: solicitudData.email_verificado,
        clienteNombre: solicitudData.nombre_cliente,
        mensaje: solicitudData.mensaje_tecnico || '',
        tecnicoId,
        tecnicoNombre,
        tipoServicio,
        fecha,
        hora,
        estado: 'scheduled',
        creadoPor,
        creadoEn: serverTimestamp()
    };
    batch.set(servicioRef, servicioData);

    // Create agenda entry /agenda/{tecnicoId}/{fecha}/{servicioId}
    const agendaRef = doc(db, 'agenda', tecnicoId, fecha, servicioRef.id);
    batch.set(agendaRef, {
        servicioId: servicioRef.id,
        hora,
        clienteNombre: solicitudData.nombre_cliente,
        clienteEmail: solicitudData.email_verificado,
        tipoServicio,
        tecnicoNombre,
        tecnicoId,
        estado: 'scheduled',
        creadoPor
    });

    // Update solicitud status
    const solicitudRef = doc(db, 'mensajes_contacto', solicitudId);
    batch.update(solicitudRef, {
        status: 'scheduled',
        estado: 'Gestionado',
        servicioId: servicioRef.id,
        tecnicoAsignado: tecnicoNombre
    });

    // Upsert tipoServicio catalog entry
    const tipoRef = doc(db, 'tiposServicio', tipoServicio.toLowerCase().replace(/\s+/g, '_'));
    batch.set(tipoRef, { nombre: tipoServicio, creadoEn: serverTimestamp() }, { merge: true });

    await batch.commit();
    return servicioRef.id;
}

// ═══════════════════════════════════════════════════════════
// 4. CANCEL / UPDATE SERVICE
//    Only the creator (creadoPor === currentUserId) can cancel.
// ═══════════════════════════════════════════════════════════
/**
 * @param {string} servicioId
 * @param {string} currentUserId
 */
export async function cancelarServicio(servicioId, currentUserId) {
    const servicioRef = doc(db, 'servicios', servicioId);
    const snap = await getDoc(servicioRef);
    if (!snap.exists()) throw new Error('Servicio no encontrado.');
    if (snap.data().creadoPor !== currentUserId) {
        throw new Error('Solo el usuario que creó este servicio puede cancelarlo.');
    }

    const { tecnicoId, fecha } = snap.data();
    const batch = writeBatch(db);

    batch.update(servicioRef, { estado: 'cancelled' });

    // Update agenda entry
    const agendaRef = doc(db, 'agenda', tecnicoId, fecha, servicioId);
    batch.update(agendaRef, { estado: 'cancelled' });

    // Revert solicitud status
    if (snap.data().solicitudId) {
        const solicitudRef = doc(db, 'mensajes_contacto', snap.data().solicitudId);
        batch.update(solicitudRef, { status: 'pending', estado: 'Pendiente', servicioId: null, tecnicoAsignado: null });
    }

    await batch.commit();
}

// ═══════════════════════════════════════════════════════════
// 5. CATALOGS — Técnicos CRUD
// ═══════════════════════════════════════════════════════════
export async function addTecnico(nombre, especialidad = '') {
    return await addDoc(collection(db, 'tecnicos'), {
        nombre,
        especialidad,
        activo: true,
        creadoEn: serverTimestamp()
    });
}

export async function deleteTecnico(tecnicoId) {
    await deleteDoc(doc(db, 'tecnicos', tecnicoId));
}

export async function getTecnicos() {
    const snap = await getDocs(query(collection(db, 'tecnicos'), where('activo', '==', true)));
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

// ═══════════════════════════════════════════════════════════
// 6. CATALOGS — Tipos de Servicio CRUD
// ═══════════════════════════════════════════════════════════
export async function addTipoServicio(nombre) {
    const id = nombre.toLowerCase().replace(/\s+/g, '_');
    await setDoc(doc(db, 'tiposServicio', id), {
        nombre,
        creadoEn: serverTimestamp()
    }, { merge: true });
    return id;
}

export async function deleteTipoServicio(tipoId) {
    await deleteDoc(doc(db, 'tiposServicio', tipoId));
}

export async function getTiposServicio() {
    const snap = await getDocs(collection(db, 'tiposServicio'));
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

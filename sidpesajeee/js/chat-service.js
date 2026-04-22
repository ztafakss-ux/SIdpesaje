// js/chat-service.js
// ─── Real-time Chat Service ─────────────────────────────────────────────

import {
    db, collection, doc, addDoc, setDoc, getDoc, getDocs,
    query, orderBy, onSnapshot, serverTimestamp, where, Timestamp
} from './firebase-config.js';

// ═══════════════════════════════════════════════════════════
// 1. SEND MESSAGE
// ═══════════════════════════════════════════════════════════
export async function sendMessage(chatId, { senderId, senderName, text }) {
    if (!text.trim()) throw new Error('El mensaje no puede estar vacío.');
    await addDoc(collection(db, 'chats', chatId, 'messages'), {
        senderId,
        senderName,
        text: text.trim(),
        timestamp: serverTimestamp()
    });
    await markAsRead(chatId, senderId);
}

// ═══════════════════════════════════════════════════════════
// 2. LISTEN MESSAGES (real-time)
// ═══════════════════════════════════════════════════════════
export function listenMessages(chatId, callback) {
    const q = query(
        collection(db, 'chats', chatId, 'messages'),
        orderBy('timestamp', 'asc')
    );
    return onSnapshot(q, (snap) => {
        const messages = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        callback(messages);
    }, (err) => {
        console.error('Error listening messages:', err);
        callback([]);
    });
}

// ═══════════════════════════════════════════════════════════
// 3. MARK AS READ
// ═══════════════════════════════════════════════════════════
export async function markAsRead(chatId, userId) {
    const readerRef = doc(db, 'chats', chatId, 'readers', userId);
    await setDoc(readerRef, { lastRead: serverTimestamp() }, { merge: true });
}

// ═══════════════════════════════════════════════════════════
// 4. GET UNREAD COUNT (one-shot, for initial load)
// ═══════════════════════════════════════════════════════════
export async function getUnreadCount(chatId, userId) {
    try {
        const readerRef = doc(db, 'chats', chatId, 'readers', userId);
        const readerSnap = await getDoc(readerRef);
        let lastRead = null;
        if (readerSnap.exists() && readerSnap.data().lastRead) {
            lastRead = readerSnap.data().lastRead;
        }

        let q;
        if (lastRead) {
            q = query(
                collection(db, 'chats', chatId, 'messages'),
                where('timestamp', '>', lastRead)
            );
        } else {
            q = query(collection(db, 'chats', chatId, 'messages'));
        }

        const snap = await getDocs(q);
        return snap.docs.filter(d => d.data().senderId !== userId).length;
    } catch (err) {
        console.error('Error getting unread count:', err);
        return 0;
    }
}

// ═══════════════════════════════════════════════════════════
// 5. LISTEN UNREAD COUNT (real-time, no race condition)
//    Two coordinated listeners: messages + reader doc.
//    Count computed client-side — no async calls inside onSnapshot.
// ═══════════════════════════════════════════════════════════
export function listenUnreadCount(chatId, userId, callback) {
    let lastReadTs = null;   // Timestamp | null
    let msgs = [];            // { senderId, timestamp }[]

    function compute() {
        const lastMs = lastReadTs?.toMillis?.() ?? 0;
        const count = msgs.filter(m => {
            if (m.senderId === userId) return false;
            const msgMs = m.timestamp?.toMillis?.() ?? 0;
            return msgMs > lastMs;
        }).length;
        callback(count);
    }

    // Watch the reader doc for this user
    const unsubReader = onSnapshot(
        doc(db, 'chats', chatId, 'readers', userId),
        (snap) => {
            lastReadTs = snap.exists() ? (snap.data().lastRead ?? null) : null;
            compute();
        },
        () => callback(0)
    );

    // Watch messages
    const unsubMessages = onSnapshot(
        query(collection(db, 'chats', chatId, 'messages'), orderBy('timestamp', 'asc')),
        (snap) => {
            msgs = snap.docs.map(d => ({
                senderId: d.data().senderId,
                timestamp: d.data().timestamp
            }));
            compute();
        },
        () => callback(0)
    );

    return () => { unsubReader(); unsubMessages(); };
}

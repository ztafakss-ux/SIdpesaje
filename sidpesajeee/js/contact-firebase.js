// js/contact-firebase.js
import { auth, db, googleProvider, signInWithPopup, signOut, onAuthStateChanged, collection, addDoc, serverTimestamp, query, where, orderBy, onSnapshot } from './firebase-config.js';
import { upsertCliente } from './services.js';


// DOM Elements
const authRequiredArea = document.getElementById('authRequiredArea');
const contactFormFields = document.getElementById('contactFormFields');
const loginBtn = document.getElementById('googleLoginBtn');
const logoutBtn = document.getElementById('googleLogoutBtn');

// User info elements
const authUserPhoto = document.getElementById('authUserPhoto');
const authUserName = document.getElementById('authUserName');
const authUserEmail = document.getElementById('authUserEmail');

// Form elements
const messageInput = document.getElementById('formMessage');
const submitBtn = document.getElementById('submitMessageBtn');
const feedbackEl = document.getElementById('formFeedback');

// User history elements
const userMessagesHistory = document.getElementById('userMessagesHistory');
const userMessagesList = document.getElementById('userMessagesList');

let currentUser = null;
let unsubscribeUserMessages = null;

// ─── AUTH STATE LISTENER ───
onAuthStateChanged(auth, (user) => {
    if (user) {
        // User is signed in
        currentUser = user;
        authRequiredArea.style.display = 'none';
        contactFormFields.style.display = 'block';
        userMessagesHistory.style.display = 'block';
        
        // Populate user data
        authUserPhoto.src = user.photoURL || 'default-avatar.png'; // Fallback if no photo
        authUserName.textContent = user.displayName || 'Usuario';
        authUserEmail.textContent = user.email;

        // Fetch user history
        loadUserMessages(user.email);
    } else {
        // User is signed out
        currentUser = null;
        authRequiredArea.style.display = 'flex';
        contactFormFields.style.display = 'none';
        userMessagesHistory.style.display = 'none';
        
        // Clear form
        messageInput.value = '';
        hideFeedback();
        
        if (unsubscribeUserMessages) {
            unsubscribeUserMessages();
            unsubscribeUserMessages = null;
        }
        userMessagesList.innerHTML = '';
    }
});

// ─── LOGIN / LOGOUT HANDLERS ───
loginBtn.addEventListener('click', async () => {
    try {
        loginBtn.style.opacity = '0.7';
        loginBtn.textContent = 'Conectando...';
        await signInWithPopup(auth, googleProvider);
    } catch (error) {
        console.error('Error logging in:', error);
        
        if (error.code === 'auth/invalid-api-key' || error.message.includes('API key')) {
            alert('Falta configurar las credenciales de Firebase. Por favor, revisa el archivo js/firebase-config.js.');
        } else {
            alert('Error al iniciar sesión con Google. ' + error.message);
        }
    } finally {
        loginBtn.style.opacity = '1';
        loginBtn.innerHTML = `
            <svg width="20" height="20" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg>
            Continuar con Google
        `;
    }
});

logoutBtn.addEventListener('click', async () => {
    try {
        await signOut(auth);
    } catch (error) {
        console.error('Error logging out:', error);
    }
});

// ─── FORM SUBMISSION ───
contactFormFields.addEventListener('submit', async (e) => {
    e.preventDefault();
    
    if (!currentUser) return;

    const requestText = messageInput.value.trim();
    if (!requestText) {
        showFeedback('Por favor, escribe tu requerimiento.', 'error');
        return;
    }

    const originalBtnText = submitBtn.innerHTML;
    submitBtn.innerHTML = 'Enviando...';
    submitBtn.disabled = true;
    hideFeedback();

    try {
        // Auto-register or update client record (no duplicates by email)
        await upsertCliente(currentUser);

        const docRef = await addDoc(collection(db, 'mensajes_contacto'), {
            // ── Legacy fields (unchanged for backwards compatibility) ──
            nombre_cliente:   currentUser.displayName || 'Usuario Google',
            email_verificado: currentUser.email,
            foto:             currentUser.photoURL || '',
            mensaje_tecnico:  requestText,
            fecha_hora:       serverTimestamp(),
            estado:           'Pendiente',
            // ── New CRM fields ──
            status:    'pending',     // CRM pipeline status
            creadoPor: currentUser.uid // owner UID for permission rules
        });
        
        console.log('Document written with ID: ', docRef.id);
        showFeedback('¡Requerimiento enviado exitosamente! Nos pondremos en contacto pronto.', 'success');
        messageInput.value = ''; // Clear form
        
        // Hide success message after 5 seconds
        setTimeout(hideFeedback, 5000);
    } catch (error) {
        console.error('Error adding document: ', error);
        if (error.code === 'permission-denied') {
            showFeedback('Error de permisos. Las reglas de Firebase bloquean la escritura.', 'error');
        } else {
            showFeedback('Hubo un error al enviar el mensaje. Revisa tu consola.', 'error');
        }
    } finally {
        submitBtn.innerHTML = originalBtnText;
        submitBtn.disabled = false;
    }
});

function showFeedback(msg, type) {
    feedbackEl.textContent = msg;
    feedbackEl.className = `form__feedback ${type}`;
}

function hideFeedback() {
    feedbackEl.className = 'form__feedback';
    feedbackEl.textContent = '';
}

// ─── USER MESSAGES HISTORY ───
function loadUserMessages(email) {
    const q = query(
        collection(db, 'mensajes_contacto'),
        where('email_verificado', '==', email),
        orderBy('fecha_hora', 'desc')
    );
    
    unsubscribeUserMessages = onSnapshot(q, (snapshot) => {
        userMessagesList.innerHTML = '';
        
        if (snapshot.empty) {
            userMessagesList.innerHTML = '<div style="color: var(--on-surface-variant); font-size: 0.9rem; text-align: center; padding: 1rem;">No tienes requerimientos previos.</div>';
            return;
        }

        snapshot.forEach((docSnapshot) => {
            const data = docSnapshot.data();
            renderUserMessageCard(docSnapshot.id, data);
        });
    }, (error) => {
        console.error('Error fetching user messages:', error);
        userMessagesList.innerHTML = '<div style="color: #ff4444; font-size: 0.9rem; text-align: center; padding: 1rem;">Error al cargar el historial. Es posible que el administrador deba crear un índice en la base de datos para habilitar esta función.</div>';
    });
}

function renderUserMessageCard(id, data) {
    // Format Date
    let dateStr = 'Fecha desconocida';
    if (data.fecha_hora && data.fecha_hora.toDate) {
        const date = data.fecha_hora.toDate();
        dateStr = date.toLocaleDateString('es-CO', { 
            month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' 
        });
    }

    const isHandled = data.estado === 'Gestionado' || data.estado === 'Respondido';
    let statusColor = isHandled ? '#1da851' : 'var(--primary)';
    
    const card = document.createElement('div');
    card.style.cssText = `
        background: rgba(255, 255, 255, 0.03);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 12px;
        padding: 1rem;
        display: flex;
        flex-direction: column;
        gap: 0.5rem;
        position: relative;
    `;

    card.innerHTML = `
        <div style="display: flex; justify-content: space-between; align-items: flex-start;">
            <span style="font-size: 0.75rem; color: rgba(255,255,255,0.5);">${dateStr}</span>
            <span style="font-size: 0.75rem; font-weight: 700; padding: 2px 8px; border-radius: 8px; background: rgba(${isHandled ? '29,168,81' : '204,0,0'}, 0.15); color: ${statusColor}; border: 1px solid rgba(${isHandled ? '29,168,81' : '204,0,0'}, 0.3);">
                ${data.estado}
            </span>
        </div>
        <p style="margin: 0; font-size: 0.95rem; color: var(--on-surface);">
            <strong>Tu requerimiento:</strong><br>
            <span style="color: var(--on-surface-variant);">${escapeHtml(data.mensaje_tecnico)}</span>
        </p>
        ${data.respuesta_admin ? `
            <div style="margin-top: 0.5rem; padding-top: 0.5rem; border-top: 1px dashed rgba(255,255,255,0.1);">
                <p style="margin: 0; font-size: 0.95rem; color: #1da851;">
                    <strong>Respuesta de SID Pesaje:</strong><br>
                    <span style="color: var(--on-surface-variant);">${escapeHtml(data.respuesta_admin)}</span>
                </p>
            </div>
        ` : ''}
    `;

    userMessagesList.appendChild(card);
}

// ─── HELPER ───
function escapeHtml(unsafe) {
    return (unsafe || '').toString()
         .replace(/&/g, "&amp;")
         .replace(/</g, "&lt;")
         .replace(/>/g, "&gt;")
         .replace(/"/g, "&quot;")
         .replace(/'/g, "&#039;");
}

import { INSTAGRAM_ACCESS_TOKEN } from './firebase-config.js';

// Envolvemos todo en un try/catch global por si algo falla en la inicialización
try {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initInstagramFeed);
    } else {
        initInstagramFeed();
    }
} catch (e) {
    console.error("Error crítico al iniciar módulo de Instagram:", e);
    forceFallback();
}

function forceFallback() {
    const feed = document.getElementById('instagram-feed');
    const fallback = document.getElementById('instagram-fallback');
    if (feed) feed.style.display = 'none';
    if (fallback) fallback.style.display = 'block';
}

async function initInstagramFeed() {
    const feedContainer = document.getElementById('instagram-feed');
    const fallbackContainer = document.getElementById('instagram-fallback');
    
    // Si no existen los contenedores en la vista actual, salir discretamente
    if (!feedContainer || !fallbackContainer) return;
    
    try {
        const CACHE_KEY = 'sidp_instagram_cache';
        const CACHE_TIME_KEY = 'sidp_instagram_time';
        const CACHE_HOURS = 1; // Reducido a 1 hora para visualización más rápida
        
        const now = Date.now();
        const cachedData = localStorage.getItem(CACHE_KEY);
        const cachedTime = localStorage.getItem(CACHE_TIME_KEY);
        
        // 1) Verificar si hay caché válido (1 hora máxima)
        if (cachedData && cachedTime && (now - parseInt(cachedTime)) < CACHE_HOURS * 60 * 60 * 1000) {
            try {
                const posts = JSON.parse(cachedData);
                renderInstagramFeed(posts, feedContainer);
                return;
            } catch (e) {
                console.error('Error al parsear el caché de Instagram', e);
            }
        }
        
        // 2) Validación Inmediata y Definitiva de Token Vacío O Por Defecto
        const isTokenInvalid = !INSTAGRAM_ACCESS_TOKEN || 
                               INSTAGRAM_ACCESS_TOKEN.trim() === '' || 
                               INSTAGRAM_ACCESS_TOKEN.includes('INSERT_YOUR_TOKEN_HERE');
                               
        if (isTokenInvalid) {
            console.warn('⚠️ Token de Instagram invalido o por defecto. Activando banner de respaldo (Fallback).');
            showFallback(feedContainer, fallbackContainer);
            return; // DETIENE EJECUCIÓN: NO SE PROCEDE AL FETCH
        }
        
        // 3) Construcción de Solicitud API con Timeout Agresivo (5 Segundos)
        const controller = new AbortController();
        const timeoutId = setTimeout(() => {
            controller.abort(); // Trunca la carga HTTP cancelando el fetch
            console.error('⏱️ Instagram API Timeout: 5 segundos excedidos. Abortando solicitud.');
            showFallback(feedContainer, fallbackContainer);
        }, 5000);
        
        // Cache Busting: parámetro de tiempo al final de la URL
        const url = `https://graph.instagram.com/me/media?fields=id,caption,media_type,media_url,thumbnail_url,permalink&limit=4&access_token=${INSTAGRAM_ACCESS_TOKEN}&t=${now}`;
        
        // 4) Ejecución del Fetch a Meta/Instagram con Headers anti-cache
        const response = await fetch(url, { 
            signal: controller.signal,
            headers: {
                'Cache-Control': 'no-cache',
                'Pragma': 'no-cache'
            }
        });
        
        // Se limpió a tiempo, evitamos el Timeout manual:
        clearTimeout(timeoutId);
        
        if (!response.ok) {
            throw new Error(`Instagram API HTTP Error: ${response.status}`);
        }
        
        const data = await response.json();
        
        if (data && data.data && data.data.length > 0) {
            // Éxito: Guardar en caché y renderizar visualmente
            localStorage.setItem(CACHE_KEY, JSON.stringify(data.data));
            localStorage.setItem(CACHE_TIME_KEY, now.toString());
            
            renderInstagramFeed(data.data, feedContainer);
        } else {
            throw new Error('La API respondió exitosamente pero no devolvió ningún post válido.');
        }
        
    } catch (error) {
        // En caso de que se haya activado el AbortController abort() entra aquí via DOMException
        console.error('❌ Fallo total al cargar Instagram Feed:', error);
        
        // Aseguramos completamente el comportamiento visual del respaldo ante cualquier excepción
        showFallback(feedContainer, fallbackContainer);
    }
}

function renderInstagramFeed(posts, container) {
    // Retirar los Skeletons removiendo todo contenido interno
    container.innerHTML = '';
    
    // Garantizamos estrictamente inyectar solo máximo 4 elementos para que combine en el CSS Grid
    const displayPosts = posts.slice(0, 4);
    
    displayPosts.forEach((post, index) => {
        const isVideo = post.media_type === 'VIDEO';
        const imageUrl = isVideo ? post.thumbnail_url : post.media_url;
        
        const a = document.createElement('a');
        a.href = 'https://www.instagram.com/sidp_col/';
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.className = 'instagram-post reveal-element';
        
        a.innerHTML = `
            <img src="${imageUrl}" alt="${post.caption ? escapeHtml(post.caption.substring(0, 50)) : 'Instagram post de Sidpesaje'}" loading="lazy" />
            <div class="instagram-overlay">
                <svg viewBox="0 0 24 24" fill="none">
                    <rect x="2" y="2" width="20" height="20" rx="5" stroke="currentColor" stroke-width="1.5"/>
                    <circle cx="12" cy="12" r="5" stroke="currentColor" stroke-width="1.5"/>
                    <circle cx="17.5" cy="6.5" r="1.5" fill="currentColor"/>
                </svg>
            </div>
            ${isVideo ? '<div class="instagram-video-icon"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></div>' : ''}
        `;
        
        container.appendChild(a);
        
        // Micro-animación en cascada de la grilla
        setTimeout(() => {
            a.classList.add('revealed');
        }, 100 + index * 100);
    });
}

function showFallback(feedContainer, fallbackContainer) {
    if (feedContainer) feedContainer.style.display = 'none';
    if (fallbackContainer) fallbackContainer.style.display = 'block';
}

function escapeHtml(unsafe) {
    return (unsafe || '').toString()
         .replace(/&/g, "&amp;")
         .replace(/</g, "&lt;")
         .replace(/>/g, "&gt;")
         .replace(/"/g, "&quot;")
         .replace(/'/g, "&#039;");
}

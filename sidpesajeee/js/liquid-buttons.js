// import { Application } from 'https://unpkg.com/@splinetool/runtime/build/runtime.js';

/**
 * Initializes the Spline 3D context on a given canvas.
 * Sets the loaded class to fade it in smoothly.
 */
const initLiquidButton = (button) => {
    // Prevent multiple initializations
    if (button.dataset.splineLoaded === 'true') return;

    const canvas = button.querySelector('.liquid-canvas');
    if (!canvas) return;

    try {
        // Spline DISABLED due to fatal production crashes
        // const app = new Application(canvas);
        // app.load('https://prod.spline.design/UxcdoJLPnSf4vjaF/scene.splinecode');

        // Add loaded class slightly delayed to allow render
        setTimeout(() => {
            canvas.classList.add('loaded');
        }, 800);

        button.dataset.splineLoaded = 'true';
    } catch (err) {
        console.warn("Failed to load Liquid Glass Spline scene:", err);
    }
};

// Setup observer on all standard buttons
const buttons = document.querySelectorAll('.btn');
buttons.forEach(btn => {
    initLiquidButton(btn); // Force unconditional initialization
});

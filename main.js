/**
 * Main Application Entry Point
 * Coordinates all modules and handles initialization
 *
 * @author Matthew Anderson
 */

// Import critical modules only - others loaded dynamically
import { debug } from './modules/debug.js';
import { motion } from './modules/capabilities.js';
import { errorHandler } from './modules/error-handler.js';
import { initThemeManager } from './modules/theme.js';
import { navigationManager } from './modules/navigation.js';

// App configuration
const APP_CONFIG = {
    name: 'Matthew Anderson Portfolio',
};

// App state - expose globally for error handler access
const appState = {
    isInitialized: false,
    initStartTime: null,
    managers: {},
};

// Expose appState for error handler notifications
if (typeof globalThis !== 'undefined') {
    globalThis.appState = appState;
}

/**
 * Import an optional module and start it. A failure only skips that feature.
 * @param {string} label - Name used in the debug log
 * @param {() => Promise<any>} load - Dynamic import
 * @param {(module: any) => any} start - Starts the feature from the loaded module
 */
async function startOptional(label, load, start) {
    try {
        return await start(await load());
    } catch (err) {
        debug.warn(`[App] ${label} skipped:`, err);
        return undefined;
    }
}

/** Run `task` when the browser is idle, at the latest after `timeout` ms. */
const whenIdle = (task, timeout = 1500) => globalThis.requestIdleCallback(task, { timeout });

/**
 * Run `task` once, as soon as `element` is within `margin` of the viewport, or after `timeout` ms,
 * whichever comes first. For features that serve a part of the page the visitor may never scroll
 * to. `timeout: null` waits for the element only (a browser without IntersectionObserver still
 * gets the timer), for a feature that is worth nothing off screen.
 */
function whenNear(element, task, { margin = '800px', timeout = 4000 } = {}) {
    let done = false;
    const run = () => {
        if (done) return;
        done = true;
        observer?.disconnect();
        task();
    };
    const observer =
        element && 'IntersectionObserver' in globalThis
            ? new IntersectionObserver(entries => entries.some(e => e.isIntersecting) && run(), {
                  rootMargin: margin,
              })
            : null;
    observer?.observe(element);
    // A real timer, not requestIdleCallback's `timeout`: that is a deadline, so the task would run
    // at the first idle moment even with the section nowhere near. `done` stops a second run.
    if (timeout !== null || !observer) setTimeout(run, timeout ?? 4000);
}

/**
 * Features that are not needed to read the page, each started on its own once the page is up.
 * Nothing here waits for anything else, so a slow one (the Worker, a font) holds up nothing.
 */
function startFeatures(uiManager) {
    // The live numbers (the projects, experience and writing are already in the page): only
    // when the About band is close, or after a while
    whenNear(document.getElementById('github-band'), () => uiManager?.loadGitHubStats());

    // Each project card's health line (CI, latest release, last push), from repo-health.json:
    // only once the cards are near, never on a timer (it is worth nothing off screen)
    whenNear(
        document.getElementById('projects'),
        () => {
            startOptional(
                'Project health',
                () => import('./modules/project-health.js'),
                m => m.initProjectHealth()
            );
        },
        { timeout: null }
    );

    // The contact form. Until its script runs it is a plain POST, which works.
    whenNear(document.getElementById('contact'), () => {
        startOptional(
            'Contact form',
            () => import('./modules/contact-form.js'),
            m => {
                m.contactForm.init();
                appState.managers.contactForm = m.contactForm;
            }
        );
    });

    // The hero's flow field: decorative, so it starts after the page is up
    whenIdle(initHeroEnhancements, 1000);

    // The command palette (Cmd/Ctrl-K, "/") and keyboard help (?, g h/a/p/c) are purely local,
    // so there is no network to wait for; the shim makes a key pressed before they load work
    whenIdle(() => {
        loadPalette();
        loadKeyboardHelp();
    }, 1000);
    installGlobalShortcuts();

    // "Currently coding" and the view counter call the Worker; both fall back on their own
    whenIdle(() => {
        startOptional(
            'Currently widget',
            () => import('./modules/currently.js'),
            async m => {
                await m.currentlyWidget.init('#currently-coding');
                appState.managers.currently = m.currentlyWidget;
            }
        );
        startOptional(
            'Edge receipt',
            () => import('./modules/edge.js'),
            m => m.initEdge()
        );
        startOptional(
            'View counter',
            () => import('./modules/views.js'),
            async m => {
                await m.viewCounter.init();
                appState.managers.views = m.viewCounter;
            }
        );
    }, 2000);

    // WebMCP: the page's own actions, offered to an AI agent in the visitor's browser. Only a
    // browser that supports it (document.modelContext) is sent the module at all.
    whenIdle(() => {
        if (!globalThis.document.modelContext && !globalThis.navigator.modelContext) return;
        startOptional(
            'WebMCP',
            () => import('./modules/webmcp.js'),
            async m => {
                appState.managers.webmcp = await m.registerWebMcp(
                    m.findModelContext(),
                    m.pageDeps()
                );
            }
        );
    }, 1000);

    // A lab experiment, off unless switched on (see /lab/): the agent view
    whenIdle(async () => {
        const { lab } = await import('./modules/capabilities.js');
        if (!lab('agent-view')) return;
        startOptional(
            'Agent view',
            () => import('./modules/agent-view.js'),
            m => m.initAgentView()
        );
    }, 1500);

    // Old #post/<slug> and #project/<slug> links: only load the redirect when there is one
    watchLegacyLinks();

    // Hidden Konami-code dev-mode easter egg (opt-in, dismissible).
    whenIdle(
        () =>
            startOptional(
                'Easter egg',
                () => import('./modules/easter-egg.js'),
                m => m.easterEgg.init()
            ),
        3000
    );
}

let palettePromise;
/** Load and start the command palette (once), resolving to it. */
function loadPalette() {
    palettePromise ??= startOptional(
        'Command palette',
        () => import('./modules/command-palette.js'),
        m => {
            m.commandPalette.init();
            appState.managers.palette = m.commandPalette;
            return m.commandPalette;
        }
    );
    return palettePromise;
}

let keyboardHelpPromise;
/** Load and start keyboard help (once), resolving to it. */
function loadKeyboardHelp() {
    keyboardHelpPromise ??= startOptional(
        'Keyboard help',
        () => import('./modules/keyboard-help.js'),
        m => {
            m.keyboardHelp.init();
            appState.managers.keyboardHelp = m.keyboardHelp;
            return m.keyboardHelp;
        }
    );
    return keyboardHelpPromise;
}

// `g` then a letter jumps to a section, within this long of the `g`
const GO_TO = { h: 'home', a: 'about', p: 'projects', c: 'contact' };
const GO_TO_WINDOW = 1200;

/** Scroll to a section and move focus there, without forcing a visible outline. */
function goToSection(id) {
    const section = document.getElementById(id);
    if (!section) return;
    section.scrollIntoView({ behavior: motion.reduced ? 'auto' : 'smooth', block: 'start' });
    section.setAttribute('tabindex', '-1');
    section.focus({ preventScroll: true });
}

/**
 * The keyboard shortcuts that must work from the first moment.
 *
 * `g` then h/a/p/c is handled here, always: it needs nothing but the page, so it is not tied to
 * a module that may still be loading (which would lose both keys, or the prefix).
 *
 * The palette and keyboard help start when the browser is idle, a moment after first paint. A
 * shortcut or click in that gap still works: this loads the module on demand and then opens it.
 * Once a module is up it handles its own keys, so this steps aside for it.
 */
function installGlobalShortcuts() {
    const isTyping = target =>
        /^(input|textarea|select)$/i.test(target?.tagName ?? '') || target?.isContentEditable;
    const dialogOpen = () => Boolean(document.querySelector('dialog[open]'));

    let goToArmed = false;
    let goToTimer = 0;
    const disarm = () => {
        goToArmed = false;
        clearTimeout(goToTimer);
    };

    document.addEventListener('keydown', event => {
        if (event.defaultPrevented || event.isComposing || event.altKey) return;
        const mod = event.metaKey || event.ctrlKey;

        // `g` then a letter. Only the help dialog may be open: any other dialog keeps its keys.
        if (!mod && !isTyping(event.target)) {
            const helpIsTheOnlyDialog = !document.querySelector('dialog[open]:not(#keyboard-help)');
            if (goToArmed) {
                const sectionId = GO_TO[event.key.toLowerCase()];
                disarm();
                if (sectionId && helpIsTheOnlyDialog) {
                    event.preventDefault();
                    // The page behind a modal is inert and cannot take focus: close help first
                    appState.managers.keyboardHelp?.close();
                    goToSection(sectionId);
                }
                return;
            }
            if ((event.key === 'g' || event.key === 'G') && helpIsTheOnlyDialog) {
                goToArmed = true;
                clearTimeout(goToTimer);
                goToTimer = setTimeout(() => (goToArmed = false), GO_TO_WINDOW);
            }
        }

        if (!appState.managers.palette) {
            const opens = mod ? event.key.toLowerCase() === 'k' : event.key === '/';
            if (opens && (mod || !isTyping(event.target))) {
                event.preventDefault();
                loadPalette().then(palette => palette?.open());
                return;
            }
        }
        if (
            !appState.managers.keyboardHelp &&
            !mod &&
            event.key === '?' &&
            !isTyping(event.target) &&
            !dialogOpen()
        ) {
            event.preventDefault();
            // Checked again when the module arrives: a dialog may have opened while it loaded
            loadKeyboardHelp().then(help => {
                if (!dialogOpen()) help?.open();
            });
        }
    });

    document.addEventListener('click', event => {
        if (appState.managers.palette || !event.target.closest?.('[data-open-palette]')) return;
        loadPalette().then(palette => palette?.open());
    });
}

/** Load the redirect for old hash links only if the address has one. */
function watchLegacyLinks() {
    let started = false;
    const check = () => {
        if (started || !/^#(post|project)\//.test(globalThis.location.hash)) return;
        started = true;
        // The module listens for later hash changes itself.
        globalThis.removeEventListener('hashchange', check);
        startOptional(
            'Legacy links',
            () => import('./modules/legacy-links.js'),
            m => {
                m.legacyLinks.init();
                appState.managers.legacyLinks = m.legacyLinks;
            }
        );
    };
    check();
    globalThis.addEventListener('hashchange', check);
}

/**
 * Initialize the application. Only what the page needs to be usable runs before `app:ready`
 * (the theme, the menu, navigation and the UI shell); every other feature starts on its own after.
 */
async function initializeApp() {
    if (appState.isInitialized) {
        debug.warn('[App] Already initialized');
        return;
    }

    appState.initStartTime = performance.now();
    debug.log(`[App] Initializing ${APP_CONFIG.name}...`);

    try {
        // The service worker and the global handlers first: they do not depend on anything
        setupGlobalEvents();

        // Critical path: the theme (prevents a flash) and the menu
        appState.managers.theme = initThemeManager();
        initMobileMenu();

        // The UI shell and navigation
        const { uiManager } = await import('./modules/ui.js');
        uiManager.init();
        appState.managers.ui = uiManager;

        navigationManager.init();
        appState.managers.navigation = navigationManager;

        appState.isInitialized = true;
        const initTime = performance.now() - appState.initStartTime;
        debug.log(`[App] Ready in ${initTime.toFixed(2)}ms`);
        globalThis.dispatchEvent(new CustomEvent('app:ready', { detail: { initTime } }));
    } catch (error) {
        debug.error('[App] Initialization error:', error);
        handleInitError(error);
    }

    // The optional features start either way: none of them needs the UI shell except the GitHub
    // numbers, so a shell that failed to load costs those numbers and nothing else (#406)
    startFeatures(appState.managers.ui);
}

/**
 * Start the hero's (capability-gated) animated background. We try the
 * WebAssembly particle flow-field first (compute in WASM, paint in JS); if WASM
 * is unavailable we fall back to the WebGL mesh-gradient shader, and if that
 * also fails the static CSS gradient stays visible. Everything is lazy-loaded
 * and only runs when device capability allows, so first paint is untouched.
 */
async function initHeroEnhancements() {
    try {
        const { canRunHeavyEffects, lab } = await import('./modules/capabilities.js');
        const { heroSeed } = await import('./modules/utils/hero-seed.js');
        if (!canRunHeavyEffects()) {
            return; // CSS fallback gradient remains visible.
        }
        const canvas = document.getElementById('hero-canvas');
        if (!canvas) {
            return;
        }

        // WASM particle flow-field on a transparent 2D canvas. If WASM can't load, the
        // stylesheet's static glow stays and nothing else is needed.
        try {
            // `?seed=` (a permalink) or the `hero-seed` lab switch (a new field each UTC day) picks a
            // different picture; with neither, the seed is 0 and the field is the one the site always drew
            const seed = heroSeed({
                search: location.search,
                now: Date.now(),
                daily: lab('hero-seed'),
            });
            const heroOptions = { reducedMotion: motion.reduced, seed };
            let handle = null;
            // An experiment, off unless asked for (`?hero=gpu`, `?lab=hero-gpu` or the switch on /lab/):
            // the same field on the GPU
            const query = new URLSearchParams(location.search);
            if (lab('hero-gpu')) {
                try {
                    const { mountHeroGpu } = await import('./modules/hero-gpu.js');
                    // `&particles=60000` asks for that many (the field's own density gives about a thousand)
                    const wanted = Number.parseInt(query.get('particles') ?? '', 10);
                    const count = Number.isFinite(wanted)
                        ? Math.min(1_000_000, Math.max(800, wanted))
                        : 0;
                    handle = await mountHeroGpu(canvas, {
                        ...heroOptions,
                        hdr: lab('hero-hdr'),
                        ...(count ? { density: 1, maxParticles: count } : {}),
                        onLost: () => canvas.classList.remove('is-active'),
                    });
                } catch (err) {
                    debug.warn('[App] GPU hero skipped:', err);
                }
            }
            if (!handle) {
                const { mountHeroSim } = await import('./modules/wasm/hero-sim.js');
                handle = await mountHeroSim(canvas, heroOptions);
            }
            if (handle) {
                appState.managers.heroCanvas = handle;
                canvas.classList.add('is-active');
                // A lab experiment, off unless switched on (see /lab/): everyone who has it on bends
                // the same field, over the presence socket the page already holds
                if (lab('hero-shared')) {
                    startOptional(
                        'Shared hero',
                        async () => ({
                            share: await import('./modules/hero-share.js'),
                            edge: await import('./modules/edge.js'),
                        }),
                        ({ share, edge }) => {
                            appState.managers.sharedHero = share.startSharedField(handle, canvas, {
                                onMessage: edge.onPresenceMessage,
                                onOpen: edge.onPresenceOpen,
                                send: edge.sendPresence,
                            });
                        }
                    );
                }
            }
        } catch (err) {
            debug.warn('[App] WASM hero core skipped:', err);
        }
    } catch (err) {
        debug.warn('[App] Hero canvas skipped:', err);
    }
}

/**
 * The mobile menu is a popover (index.html): the button opens it, and the browser closes it on
 * Escape or a click outside and returns focus, all before and without this script. What the
 * browser cannot know is that a tapped link should close it too, and that widening the window to
 * the desktop bar leaves nothing open. A browser without popover gets the class-toggling menu,
 * fetched only then.
 */
function initMobileMenu() {
    const navMenu = document.getElementById('nav-menu');
    if (!navMenu) return;

    if (!('popover' in HTMLElement.prototype)) {
        import('./modules/menu-fallback.js').then(m => m.initMenuFallback()).catch(() => {});
        return;
    }

    const close = () => navMenu.matches(':popover-open') && navMenu.hidePopover();
    navMenu.addEventListener('click', event => event.target.closest?.('a') && close());
    globalThis
        .matchMedia('(min-width: 48rem)')
        .addEventListener('change', event => event.matches && close());
}

/**
 * Setup global event handlers
 */
function setupGlobalEvents() {
    // Uncaught errors and unhandled rejections are counted on /status/ (modules/error-report.js,
    // loaded only when one happens). Only script errors: a failed image or stylesheet also fires
    // `error` on window in the capture phase, but never reaches this bubbling listener.
    const report = event =>
        import('./modules/error-report.js').then(m => m.reportError(event)).catch(() => {});
    globalThis.addEventListener('error', event => {
        debug.error('[App] Uncaught error:', event.error);
        report(event);
    });
    globalThis.addEventListener('unhandledrejection', event => {
        debug.error('[App] Unhandled rejection:', event.reason);
        report(event);
    });

    // Handle online/offline
    globalThis.addEventListener('online', () => {
        debug.log('[App] Connection restored');
        document.body.classList.remove('offline');
        const { ui } = appState.managers;
        if (ui && ui.showNotification) {
            ui.showNotification('Connection restored', 'success', 3000);
        }
    });

    globalThis.addEventListener('offline', () => {
        debug.log('[App] Connection lost');
        document.body.classList.add('offline');
        const { ui } = appState.managers;
        if (ui && ui.showNotification) {
            ui.showNotification('You are offline', 'warning', 5000);
        }
    });

    // Service worker registration: after startup, from its own module (it needs the Trusted Types policy)
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
        whenIdle(() =>
            import('./modules/sw-register.js')
                .then(m =>
                    m.registerServiceWorker(() =>
                        appState.managers.ui?.showNotification?.(
                            'Site updated. Refresh for the latest version.',
                            'info',
                            8000
                        )
                    )
                )
                .catch(() => {})
        );
    }
}

/**
 * Handle initialization errors gracefully
 */
function handleInitError(error) {
    // Log to error handler
    errorHandler.handle(error, {
        showUser: true,
        context: { phase: 'initialization' },
    });
}

// Polyfill for requestIdleCallback (Safari)
globalThis.requestIdleCallback =
    globalThis.requestIdleCallback ||
    function (cb) {
        const start = Date.now();
        return setTimeout(() => {
            cb({
                didTimeout: false,
                timeRemaining: () => Math.max(0, 50 - (Date.now() - start)),
            });
        }, 1);
    };

// Initialize when DOM is ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeApp);
} else {
    // DOM already loaded
    initializeApp();
}

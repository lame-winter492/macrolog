/// <reference types="vite/client" />

/** True in the GitHub Pages build: data lives in the browser, not the Rust server. */
declare const __LOCAL_STORAGE__: boolean;
/** True only for the bundled React Native app. */
declare const __NATIVE_MOBILE__: boolean;
/** Hashes of the two downloads of the Pages build, so a new version is never mixed with an old one. */
declare const __WASM_VERSION__: string;
declare const __FOODS_VERSION__: string;

/** Installable GitHub Pages build. */
declare const __PWA__: boolean;

// Offline `next build` (sandbox/CI without Google Fonts): NEXT_FONT_GOOGLE_MOCKED_RESPONSES=$PWD/loadtest/fonts-offline.cjs
// Every font URL gets a stub @font-face, so pages render with fallback fonts. Never use for a real deploy.
const css = (family) => `@font-face { font-family: '${family}'; font-style: normal; font-weight: 400; src: url(${__filename}) format('woff2'); }\n`;
module.exports = new Proxy({}, { get: (_t, url) => css(/family=([^:&]+)/.exec(String(url))?.[1]?.replace(/\+/g, " ") ?? "Stub") });

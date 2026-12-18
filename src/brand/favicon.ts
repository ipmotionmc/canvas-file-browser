// Resolve relative to the module in both Vite roots and subpath deployments.
const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
if (icon) icon.href = new URL('./mark.svg', import.meta.url).href

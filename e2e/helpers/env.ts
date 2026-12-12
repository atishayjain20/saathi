export const WEB_URL = 'http://localhost:5273'
export const API_URL = 'http://localhost:3101'
// Listed in ADMIN_PHONES in api/.env: whoever logs in with it is an admin.
export const ADMIN_PHONE = '+919812345670'
// Phone-sized browser, used by the project and by every extra browser context a test opens.
export const MOBILE = { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true } as const

# App profile

start: npm run dev
url: http://localhost:5173
ready: log /Local:\s+http/
timeout: 60

<!-- For an Electron app, add: electron: dist/main.js -->

## Reaching the test state

1. Run `npm run db:seed` once; it creates the shopper account below.
2. Sign in at /login with the email and password values.

## Test values

| Name | Value | Source |
|------|-------|--------|
| email | shopper@example.test | prisma/seed.ts |
| password | test-only-password | prisma/seed.ts |

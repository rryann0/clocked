import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// npx playwright test -c playwright.pictures.config.ts: pictures of the page for the docs
export default defineConfig({ ...base, testDir: 'e2e/tools', testIgnore: [], workers: 1, timeout: 300_000 });

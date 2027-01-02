import test from 'node:test';
import assert from 'node:assert/strict';
import { buildZitadelPasswordResetUrlTemplate } from '@/lib/zitadel-login-ui';

test('Password reset origin resolution regression suite (P3-21)', async (t) => {
  await t.test(
    'In development, an incoming http://localhost:3000 origin resolves to the trusted webRedirectUri origin from config',
    () => {
      const originalEnv = {
        NODE_ENV: process.env.NODE_ENV,
        ZITADEL_REDIRECT_URI: process.env.ZITADEL_REDIRECT_URI,
        ZITADEL_ISSUER_URL: process.env.ZITADEL_ISSUER_URL,
      };

      try {
        (process.env as Record<string, string | undefined>).NODE_ENV =
          'development';
        delete process.env.ZITADEL_REDIRECT_URI;
        delete process.env.ZITADEL_ISSUER_URL;

        const trustedRedirectUri = 'https://preview.qlaok.vn/api/auth/callback';
        const result = buildZitadelPasswordResetUrlTemplate(
          'http://localhost:3000',
          {
            issuerUrl: 'https://auth.vunph.click',
            webRedirectUri: trustedRedirectUri,
          }
        );

        assert.equal(
          result,
          'https://preview.qlaok.vn/login?mode=reset&userID={{.UserID}}&code={{.Code}}&orgID={{.OrgID}}'
        );
      } finally {
        for (const [key, value] of Object.entries(originalEnv)) {
          if (value === undefined) {
            delete process.env[key];
          } else {
            (process.env as Record<string, string | undefined>)[key] = value;
          }
        }
      }
    }
  );

  await t.test(
    'In production, untrusted caller origin and caller webRedirectUri do not override process.env.ZITADEL_REDIRECT_URI',
    () => {
      const originalEnv = {
        NODE_ENV: process.env.NODE_ENV,
        ZITADEL_REDIRECT_URI: process.env.ZITADEL_REDIRECT_URI,
        ZITADEL_ISSUER_URL: process.env.ZITADEL_ISSUER_URL,
      };

      try {
        (process.env as Record<string, string | undefined>).NODE_ENV =
          'production';
        process.env.ZITADEL_REDIRECT_URI =
          'https://configured.qlaok.test/api/auth/callback';
        delete process.env.ZITADEL_ISSUER_URL;

        const result = buildZitadelPasswordResetUrlTemplate(
          'https://attacker-origin.example.com',
          {
            issuerUrl: 'https://auth.vunph.click',
            webRedirectUri: 'https://phishing-redirect.example.com/callback',
          }
        );

        assert.equal(
          result,
          'https://configured.qlaok.test/login?mode=reset&userID={{.UserID}}&code={{.Code}}&orgID={{.OrgID}}'
        );
      } finally {
        for (const [key, value] of Object.entries(originalEnv)) {
          if (value === undefined) {
            delete process.env[key];
          } else {
            (process.env as Record<string, string | undefined>)[key] = value;
          }
        }
      }
    }
  );

  await t.test(
    'Production fails closed when the configured redirect is invalid or points to the issuer',
    () => {
      const originalEnv = {
        NODE_ENV: process.env.NODE_ENV,
        ZITADEL_REDIRECT_URI: process.env.ZITADEL_REDIRECT_URI,
        ZITADEL_ISSUER_URL: process.env.ZITADEL_ISSUER_URL,
      };

      try {
        (process.env as Record<string, string | undefined>).NODE_ENV =
          'production';

        for (const redirect of [
          'not-a-valid-url',
          'javascript:alert(1)',
          'https://user:pass@evil.example.com/callback',
          'https://auth.example.test/api/auth/callback',
          '',
        ]) {
          process.env.ZITADEL_ISSUER_URL = 'https://auth.example.test';
          process.env.ZITADEL_REDIRECT_URI = redirect;
          assert.throws(
            () => buildZitadelPasswordResetUrlTemplate('https://attacker.example.test'),
            /AUTH_EMAIL_ORIGIN_NOT_CONFIGURED/
          );
        }
      } finally {
        for (const [key, value] of Object.entries(originalEnv)) {
          if (value === undefined) {
            delete process.env[key];
          } else {
            (process.env as Record<string, string | undefined>)[key] = value;
          }
        }
      }
    }
  );
});

// Test values for settings that are read when a file is loaded. No .env is needed to run the tests.
process.env.COOKIES_ENCRYPTION ??= 'unit-test-only-cookies-encryption-key';
process.env.JWT_ACCESS_SECRET_KEY ??= 'unit-test-only-access-key-000000';
process.env.JWT_REFRESH_SECRET_KEY ??= 'unit-test-only-refresh-key-00000';

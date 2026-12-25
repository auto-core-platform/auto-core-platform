# API error codes

These files are the only place where API error codes, their texts and their client visibility are written by hand.

1. Throw the code in the API, then add it once to the file of its module: `"CODE": { "en": "…", "de": "…", "public": true }`. A code thrown in an HTTP exception must be `public: true` (the check enforces it). `public: false` is only for codes that are never thrown to clients, such as import row issues or log codes.
2. Optional fields: `params` (body fields with a text or number, also usable as `{{name}}` in both texts), `nullableParams` (those `params` that may be sent as `null`), `structuredParams` (lists and objects; each name needs a sanitizer in `../client-safe-http-error-codes.ts`), `note` (why the code exists, ticket).
3. Run `npm run error-codes:generate` and commit the result. Never edit the generated files: the registry JSON, `public-error-codes.ts` and `codes` in `locales/{de,en}/errors.json`.
4. `npm run error-codes:check` (also in CI) names every code that is missing here, listed twice, without a text or not generated.

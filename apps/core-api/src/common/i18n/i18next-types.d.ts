import 'i18next';

declare module 'i18next' {
  interface CustomTypeOptions {
    // i18next 27 turns this on by default; our translators build keys dynamically, so keep the v26 types.
    strictInterpolationChecks: false;
  }
}

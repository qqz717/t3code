import { initializeGT } from "gt-react";

import { loadOptionalChunk } from "../lib/chunkReloadGuard";
import priorityTranslations from "./custom-translations.json";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "./locales";

const prioritiesByLocale: Readonly<Record<string, Readonly<Record<string, unknown>>>> =
  priorityTranslations;

// English is the source text, so it never loads a chunk.
async function loadTranslations(locale: string): Promise<unknown> {
  if (locale === DEFAULT_LOCALE) return {};
  const module: { default: unknown } = await loadOptionalChunk(
    () => import(`./translations/${locale}.json`),
  );
  const catalog = module.default;
  if (typeof catalog !== "object" || catalog === null) return catalog;
  return { ...catalog, ...prioritiesByLocale[locale] };
}

initializeGT({
  defaultLocale: DEFAULT_LOCALE,
  locales: [...SUPPORTED_LOCALES],
  loadTranslations,
});

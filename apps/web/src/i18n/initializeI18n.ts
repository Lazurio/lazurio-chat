import { initializeGT } from "gt-react";

import { nameCatalog } from "../lazurio/productName";
import { loadOptionalChunk } from "../lib/chunkReloadGuard";
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "./locales";

// English is the source text, so it never loads a chunk.
async function loadTranslations(locale: string): Promise<unknown> {
  if (locale === DEFAULT_LOCALE) return {};
  const module: { default: Record<string, unknown> } = await loadOptionalChunk(
    () => import(`./translations/${locale}.json`),
  );
  return import.meta.env.PROD ? nameCatalog(module.default) : module.default;
}

initializeGT({
  defaultLocale: DEFAULT_LOCALE,
  locales: [...SUPPORTED_LOCALES],
  loadTranslations,
});

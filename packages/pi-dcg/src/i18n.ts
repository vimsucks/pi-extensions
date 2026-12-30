import { readFileSync } from "node:fs";

// Pi can reload TypeScript while Node keeps the previous JSON modules cached.
function readStrings(locale: "en" | "zh"): Record<string, string> {
  return JSON.parse(readFileSync(new URL(`./locales/${locale}.json`, import.meta.url), "utf8"));
}

const english = readStrings("en");
const namespace = "@vimsucks/pi-dcg";
export let getActiveLocale: () => string | undefined = () => undefined;
let translate = (_key: string, fallback: string) => fallback;

// Standalone installs without the optional SDK keep the English interface.
try {
  const sdk = "@juicesharp/rpiv-i18n";
  const { registerStrings, scope, getActiveLocale: currentLocale } = await import(sdk);
  getActiveLocale = currentLocale;
  registerStrings(namespace, { en: english, zh: readStrings("zh") });
  translate = scope(namespace);
} catch (error) {
  if (!["ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND", "ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
}

export function t(key: string, fallback: string): string {
  return translate(key, english[key] ?? fallback);
}

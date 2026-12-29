import english from "./locales/en.json" with { type: "json" };
import zh from "./locales/zh.json" with { type: "json" };

const namespace = "@vimsucks/pi-inline-skills";
let translate = (_key: string, fallback: string) => fallback;

// Standalone installs without the optional SDK keep the English interface.
try {
  const sdk = "@juicesharp/rpiv-i18n";
  const { registerStrings, scope } = await import(sdk);
  registerStrings(namespace, { en: english, zh });
  translate = scope(namespace);
} catch (error) {
  if (!["ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND", "ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
}

export function t(key: string, fallback: string): string {
  return translate(key, (english as Record<string, string>)[key] ?? fallback);
}

// JSON Schemas of the protocol, generated from shared/protocol.ts (the source of truth) into
// docs/spec/schema/. `npm run spec:gen` writes them; `npm run spec:check` fails when a committed
// schema differs from what the types give now (a type changed without its schema, or the reverse).

import fs from "node:fs";
import path from "node:path";
import { createGenerator } from "ts-json-schema-generator";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = process.env.HAMEAU_SPEC_DIR || path.join(ROOT, "docs", "spec", "schema");
const SOURCE = path.join(ROOT, "shared", "protocol.ts");

/** The types a client or a server can check against, by spec. */
export const SCHEMAS: Record<string, string[]> = {
  declarations: ["DeclareRequest", "DeclareResponse"],
  "local-api": ["HealthResponse", "StatusResponse", "HameauState", "Action", "ActionResponse", "ErrorResponse", "ConversationResponse", "ChoicesResponse", "ReadResponse"],
  publication: ["PublicBuilding", "PublicCosts", "DeviceStartResponse", "DeviceTokenRequest", "DeviceTokenResponse", "MeResponse"],
  missions: ["PublicCapabilities", "MissionRequest", "MissionsResponse", "MissionStatusBody"],
};

/** Publication payloads are strict: a team server refuses unknown fields, and a new field means a new `v`.
 *  Every other schema is open, because a reader ignores the fields it doesn't know and a minor version may
 *  add some (docs/spec/README.md, Versions). */
export const STRICT = new Set(["PublicBuilding", "PublicCosts", "PublicCapabilities", "MissionRequest", "MissionsResponse", "MissionStatusBody"]);

export function generate(): Map<string, string> {
  const generator = (additionalProperties: boolean) =>
    createGenerator({
      path: SOURCE,
      tsconfig: path.join(ROOT, "scripts", "spec.tsconfig.json"),
      skipTypeCheck: true,
      additionalProperties,
      expose: "export",
      topRef: false,
      jsDoc: "extended",
      sortProps: true,
    });
  const strict = generator(false);
  const open = generator(true);
  const out = new Map<string, string>();
  for (const names of Object.values(SCHEMAS)) {
    for (const type of names) {
      const gen = STRICT.has(type) ? strict : open;
      const { $schema: _draft, ...schema } = gen.createSchema(type) as Record<string, unknown>;
      const file = `${type}.schema.json`;
      const full = { $schema: "http://json-schema.org/draft-07/schema#", $id: `https://hameau.io/spec/schema/${file}`, ...schema };
      out.set(file, JSON.stringify(full, null, 2) + "\n");
    }
  }
  return out;
}

if (import.meta.main) {
  const check = process.argv.includes("--check");
  const want = generate();
  if (!check) {
    fs.mkdirSync(OUT, { recursive: true });
    for (const f of fs.readdirSync(OUT)) if (f.endsWith(".schema.json") && !want.has(f)) fs.rmSync(path.join(OUT, f));
    for (const [f, text] of want) fs.writeFileSync(path.join(OUT, f), text);
    console.log(`${want.size} schémas écrits dans docs/spec/schema/`);
  } else {
    const problems: string[] = [];
    const have = fs.existsSync(OUT) ? fs.readdirSync(OUT).filter((f) => f.endsWith(".schema.json")) : [];
    for (const [f, text] of want) {
      const p = path.join(OUT, f);
      if (!fs.existsSync(p)) problems.push(`manquant : ${f}`);
      else if (fs.readFileSync(p, "utf8") !== text) problems.push(`différent des types : ${f}`);
    }
    for (const f of have) if (!want.has(f)) problems.push(`en trop : ${f}`);
    if (problems.length) {
      console.error(`Les schémas ne correspondent plus à shared/protocol.ts :\n  ${problems.join("\n  ")}\nLance npm run spec:gen, relis le diff, et change la version du protocole si un champ est retiré ou renommé (docs/spec/README.md).`);
      process.exit(1);
    }
    console.log(`spec:check : ${want.size} schémas à jour`);
  }
}

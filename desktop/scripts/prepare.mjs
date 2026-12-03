// The app ships the very same helper as the website: copied in before every start and build.
import { copyFileSync, existsSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
copyFileSync(at("../../public/jira-helper.mjs"), at("../jira-helper.mjs"));
// Optional, not committed: { "jiraUrl": "https://jira.example.com/jira" } pre-fills the address.
if (!existsSync(at("../defaults.json"))) writeFileSync(at("../defaults.json"), "{}\n");

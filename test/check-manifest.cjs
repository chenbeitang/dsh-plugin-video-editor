const { createRequire } = require("node:module");
const req = createRequire("C:/Users/zaki.chen/.dsh/profiles/desktop/package.json");
const yaml = req("js-yaml");
const fs = require("node:fs");
console.log(JSON.stringify(yaml.load(fs.readFileSync("cordis.patch.yml", "utf8"))));

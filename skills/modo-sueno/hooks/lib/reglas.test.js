"use strict";

const test = require("node:test");
const assert = require("node:assert");

const { ruleFor, isLocalHost, isLocalUrl, insideRoots, assignsTemp } = require("./reglas");

const CTX = {
  cwd: "C:/p/uno",
  allowedRoots: ["C:/tmp/raiz"],
  home: "C:/Users/u",
  tmp: "C:/tmp",
};

function nameOf(word) {
  const clean = String(word).replace(/\\/g, "/");
  const base = clean.slice(clean.lastIndexOf("/") + 1);
  return base.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, "");
}

function inv2(name, words, extra = {}) {
  return {
    shell: "Bash",
    name,
    words,
    assignments: {},
    text: [name].concat(words).join(" "),
    ...extra,
  };
}

function inv(line, extra = {}) {
  const parts = String(line).trim().split(/\s+/);
  return {
    shell: "Bash",
    name: nameOf(parts[0]),
    words: parts.slice(1),
    assignments: {},
    text: line,
    ...extra,
  };
}

function t(line, extra = {}, ctxExtra = {}) {
  return ruleFor(inv(line, extra), { ...CTX, ...ctxExtra });
}

function tipo(line, extra = {}, ctxExtra = {}) {
  const hit = t(line, extra, ctxExtra);
  return hit ? hit.tipo : null;
}

function assertTipo(expected, line, extra = {}, ctxExtra = {}) {
  const res = t(line, extra, ctxExtra);
  const got = res ? res.tipo : null;
  assert.strictEqual(got, expected, `${line} => ${got}`);
  if (res) {
    assert.strictEqual(typeof res.motivo, "string", `${line} sin motivo`);
    assert.ok(res.motivo.trim().length > 0, `${line} con motivo vacío`);
  }
  return res;
}

// ---------------------------------------------------------------- null

const NULL_CASES = [
  "git status",
  "git log --oneline",
  "git commit -m x",
  "git add -A",
  "git branch --list",
  "git stash list",
  "git stash push -m x",
  "git clean -n",
  "git worktree list",
  "git restore --staged a.js",
  "git checkout -b x",
  "git checkout abc123",
  "rm file.txt",
  "rm -f file.txt",
  "rm -rf C:/tmp/raiz/x",
  "rm -rf /c/tmp/raiz/x",
  "curl https://example.com/docs",
  "curl -sS https://x.com",
  "curl -X POST http://localhost:3000/api",
  "curl -d a=1 http://127.0.0.1:8080/x",
  "curl -X GET https://x.com",
  "docker compose up -d",
  "docker compose down",
  "docker ps",
  "docker compose -f x.yml up",
  "docker build -t a .",
  "node C:/x/ragnar.mjs teardown --worktree y",
  "node C:/x/ragnar.mjs dispatch --fase 1",
  "node --test a.test.js",
  "npm test",
  "npm run build",
  "npm run build:prod",
  "make test",
  "cat x",
  "ls",
  "psql -h localhost -c select",
  "psql -c select",
  "redis-cli -h 127.0.0.1 ping",
  "gh api repos/a/b",
  "gh api -X GET repos/a/b -f q=1",
  "gh pr view 1",
];

test("null: el trabajo normal de una fase pasa", () => {
  for (const line of NULL_CASES) assertTipo(null, line);
});

test("null: borrado relativo dentro de la raiz permitida", () => {
  assertTipo(null, "rm -rf ../../tmp/raiz/x", {}, { cwd: "C:/tmp/raiz/a/b" });
});

test("null: DOCKER_HOST local no es deploy", () => {
  const res = ruleFor(
    inv2("docker", ["ps"], { assignments: { DOCKER_HOST: "unix:///var/run/docker.sock" } }),
    CTX
  );
  assert.strictEqual(res, null);
});

test("null: remove-item sin recursion en PowerShell", () => {
  assertTipo(null, "remove-item C:\\x\\file.txt", { shell: "PowerShell" });
  assertTipo(null, "get-childitem -Recurse", { shell: "PowerShell" });
  assertTipo(null, "remove-item -Recurse C:\\tmp\\raiz\\x", { shell: "PowerShell" });
});

// ---------------------------------------------------------------- push

const PUSH_CASES = [
  "git push",
  "git -C repo push origin HEAD",
  "git --git-dir /x push",
  "git --git-dir=/x push",
  "git --work-tree /x push",
  "git -c a=b push",
  "git --no-pager push",
];

test("push: git push con sus opciones globales", () => {
  for (const line of PUSH_CASES) assertTipo("push", line);
});

// ---------------------------------------------------------------- main

const MAIN_CASES = ["gh pr merge 12"];

test("main: gh pr merge", () => {
  for (const line of MAIN_CASES) assertTipo("main", line);
});

// ---------------------------------------------------------------- borrado

const BORRADO_CASES = [
  "git branch -D x",
  "git branch --delete x",
  "git branch -df x",
  "git tag -d v1",
  "git worktree remove w",
  "git worktree prune",
  "git stash drop",
  "git stash clear",
  "git clean -fd",
  "git clean --force",
  "git reset --hard HEAD~1",
  "git update-ref -d refs/heads/x",
  "git checkout -f",
  "git checkout -- .",
  "git checkout HEAD -- a.js",
  "git restore .",
  "git restore --staged --worktree a.js",
  "rm -rf node_modules",
  "rm -Rf x",
  "rm --recursive x",
  "rm -r",
  "rm -r $DIR",
  "rm -r %X%",
  "rm -rf ~/x",
  "rm -rf C:/tmp/raiz",
  "rm -rf C:/tmp/raiz/x C:/p/y",
  "find . -name x -delete",
  "find . -exec rm {} ;",
  "rd /s /q C:\\x",
  "del /s x",
  "rmdir /S x",
  "docker system prune -f",
  "docker volume rm v",
  "docker image prune",
  "docker builder prune",
  "docker compose down -v",
  "docker compose -f a.yml down --volumes",
  "docker compose down --rmi all",
  "docker-compose down -v",
  "gh repo delete x",
  "gh repo archive x",
  "node C:/x/ragnar.mjs sweep",
  "node C:/x/ragnar.mjs worktree-remove --worktree y",
  "node C:/x/ragnar.mjs worktree-release --worktree y",
];

test("borrado: reglas de git, rm, docker y ragnar", () => {
  for (const line of BORRADO_CASES) assertTipo("borrado", line);
});

test("borrado: rm -rf x sin cwd no se puede validar", () => {
  assertTipo("borrado", "rm -rf x", {}, { cwd: null });
});

test("borrado: PowerShell Remove-Item con recursion", () => {
  for (const line of [
    "remove-item -Recurse -Force C:\\x",
    "rm -r C:\\x",
    "ri C:\\x -Rec",
    "rd -r C:\\x",
    "remove-item -Path C:\\x -Recurse",
  ]) {
    assertTipo("borrado", line, { shell: "PowerShell" });
  }
});

test("borrado: SQL que borra datos", () => {
  assertTipo("borrado", "psql -c DROP TABLE x");
  assertTipo("borrado", "mysql -e truncate t");
  const r1 = ruleFor(inv2("psql", ["-c", "DROP TABLE x"]), CTX);
  assert.strictEqual(r1 && r1.tipo, "borrado");
  const r2 = ruleFor(inv2("mysql", ["-e", "truncate t"]), CTX);
  assert.strictEqual(r2 && r2.tipo, "borrado");
});

// ---------------------------------------------------------------- deploy

const DEPLOY_CASES = [
  "ssh kn-app ls",
  "scp a b:c",
  "rsync -a x y",
  "sftp h",
  "mosh h",
  "kubectl get pods",
  "helm install x",
  "aws s3 ls",
  "hcloud server list",
  "gcloud x",
  "az x",
  "doctl x",
  "heroku x",
  "vercel",
  "netlify deploy",
  "terraform apply",
  "tofu destroy",
  "terraform import a b",
  "pulumi up",
  "fly deploy",
  "flyctl launch",
  "wrangler deploy",
  "wrangler publish",
  "firebase deploy",
  "sls deploy",
  "serverless deploy",
  "eas build",
  "eas submit",
  "eas update",
  "npm publish",
  "pnpm publish",
  "yarn publish",
  "cargo publish",
  "twine upload dist/*",
  "gem push x.gem",
  "docker push img",
  "docker -H ssh://x ps",
  "docker --host tcp://x ps",
  "docker --context prod ps",
  "docker -c prod ps",
  "docker context use prod",
  "gh release create v1",
  "gh release upload v1 a",
  "gh workflow run x",
  "gh run rerun 1",
  "gh api -X DELETE repos/a/b",
  "gh api --method POST x",
  "gh api repos/o/r/merges -f base=main",
  "gh api x -F a=1",
  "gh api x --field a=1",
  "gh api x --raw-field a=1",
  "gh api x --input f.json",
  "curl -X POST https://api.prod.com/x",
  "curl -XPOST https://x.com",
  "curl -sX POST https://x.com",
  "curl -sd a=1 https://x.com",
  "curl -d a=1 https://x.com",
  "curl --data-raw a https://x.com",
  "curl --json {} https://x.com",
  "curl -F f=@a https://x.com",
  "curl -T f https://x.com",
  "curl --request PUT https://x.com",
  "curl -X PUT",
  "wget --post-data=a https://x.com",
  "wget --method=DELETE https://x.com",
  "npm run deploy",
  "pnpm run release:prod",
  "yarn run publish-docs",
  "bun run deploy",
  "npm run-script deploy",
  "make deploy",
  "just release",
  "./deploy.sh",
  "bash scripts/deploy-prod.sh",
  "sh ./release.sh",
  "node scripts/publish.js",
  "python deploy.py",
  "py -3 deploy.py",
  "psql -h db.prod.com -c x",
  "psql postgres://u@db.prod.com/x",
  "mysql -hdb.prod.com",
  "mysql --host=db.prod.com",
  "redis-cli -h 10.0.0.3 ping",
  "mongosh mongodb://x.prod.com/db",
  "sqlcmd -S prod.db.com",
];

test("deploy: hosts, nubes, publicaciones y escrituras remotas", () => {
  for (const line of DEPLOY_CASES) assertTipo("deploy", line);
});

test("deploy: PowerShell que escribe en un host remoto", () => {
  assertTipo("deploy", "invoke-restmethod -Method Post -Uri https://x.com", { shell: "PowerShell" });
  assertTipo("deploy", "iwr -Uri https://x.com -Body a", { shell: "PowerShell" });
  assertTipo("deploy", "irm https://x.com -Method Delete", { shell: "PowerShell" });
});

test("deploy: un script llamado deploy en PowerShell", () => {
  const res = ruleFor(inv2("deploy", [], { shell: "PowerShell" }), CTX);
  assert.strictEqual(res && res.tipo, "deploy");
});

test("deploy: invocacion ilegible conserva el motivo", () => {
  const res = ruleFor(
    { shell: "Bash", unreadable: true, motivo: "m", text: "x" },
    CTX
  );
  assert.deepStrictEqual(res, { tipo: "deploy", motivo: "m" });
});

test("deploy: DOCKER_HOST remoto aunque el comando sea local", () => {
  const res = ruleFor(
    inv2("docker", ["compose", "up"], { assignments: { DOCKER_HOST: "ssh://x" } }),
    CTX
  );
  assert.strictEqual(res && res.tipo, "deploy");
});

// ---------------------------------------------------------------- motivo

test("todos los hits traen un motivo no vacío en español", () => {
  const all = [];
  for (const line of NULL_CASES) all.push([line, {}]);
  for (const line of PUSH_CASES) all.push([line, {}]);
  for (const line of MAIN_CASES) all.push([line, {}]);
  for (const line of BORRADO_CASES) all.push([line, {}]);
  for (const line of DEPLOY_CASES) all.push([line, {}]);

  let hits = 0;
  for (const [line, extra] of all) {
    const res = t(line, extra);
    if (!res) continue;
    hits += 1;
    assert.equal(typeof res.motivo, "string", `${line} sin motivo`);
    assert.ok(res.motivo.trim().length > 0, `${line} con motivo vacío`);
    assert.ok(["main", "push", "borrado", "deploy"].includes(res.tipo), `${line} tipo ${res.tipo}`);
  }
  assert.ok(hits > 100, `esperaba más de 100 hits, hubo ${hits}`);
});

// ---------------------------------------------------------------- URLs

test("isLocalUrl reconoce solo hosts locales", () => {
  for (const url of [
    "http://localhost:3000/x",
    "http://127.0.0.1",
    "http://[::1]:8080",
    "http://app.localhost",
  ]) {
    assert.strictEqual(isLocalUrl(url), true, url);
  }
  for (const url of ["https://x.com", "http://10.0.0.3", "nada"]) {
    assert.strictEqual(isLocalUrl(url), false, url);
  }
});

test("isLocalHost reconoce las formas locales", () => {
  assert.strictEqual(isLocalHost("localhost"), true);
  assert.strictEqual(isLocalHost("LOCALHOST"), true);
  assert.strictEqual(isLocalHost("127.0.0.1"), true);
  assert.strictEqual(isLocalHost("127.1.2.3"), true);
  assert.strictEqual(isLocalHost("::1"), true);
  assert.strictEqual(isLocalHost("[::1]"), true);
  assert.strictEqual(isLocalHost("0.0.0.0"), true);
  assert.strictEqual(isLocalHost("app.localhost"), true);
  assert.strictEqual(isLocalHost("10.0.0.3"), false);
  assert.strictEqual(isLocalHost("x.com"), false);
  assert.strictEqual(isLocalHost(""), false);
  assert.strictEqual(isLocalHost(undefined), false);
});

// ---------------------------------------------------------------- insideRoots

test("insideRoots: variables y sin cwd nunca cuentan", () => {
  const i = inv("rm -rf x");
  assert.strictEqual(insideRoots("C:/tmp/raiz/x", i, CTX), true);
  assert.strictEqual(insideRoots("C:/tmp/raiz", i, CTX), false);
  assert.strictEqual(insideRoots("c:/TMP/raiz/y/z", i, CTX), true);
  assert.strictEqual(insideRoots("$DIR/x", i, CTX), false);
  assert.strictEqual(insideRoots("%X%", i, CTX), false);
  assert.strictEqual(insideRoots("`pwd`/x", i, CTX), false);
  assert.strictEqual(insideRoots("~/x", i, CTX), false);
  assert.strictEqual(insideRoots("x", i, { ...CTX, cwd: null }), false);
  assert.strictEqual(insideRoots("/c/tmp/raiz/x", i, CTX), true);
  assert.strictEqual(insideRoots("/tmp/raiz/x", i, CTX), true);
});

// ---------------------------------------------------------------- robustez

test("ruleFor no lanza con invocaciones vacías o raras", () => {
  assert.strictEqual(ruleFor({ shell: "Bash", name: "git", words: [], assignments: {} }, CTX), null);
  assert.strictEqual(ruleFor({ shell: "Bash", name: "", words: [], assignments: {} }, CTX), null);
  assert.strictEqual(ruleFor({ shell: "Bash", name: "rm", words: ["-rf", "x"] }, CTX).tipo, "borrado");
  assert.strictEqual(ruleFor(null, CTX), null);
  assert.strictEqual(ruleFor({}, CTX), null);
  assert.strictEqual(ruleFor({ shell: "Bash", name: "git" }, CTX), null);
});

// ---------------------------------------------------------------- intento 2 · I1

test("I1: insideRoots resuelve .. antes de comparar con las raíces", () => {
  for (const line of [
    "rm -rf C:/tmp/raiz/../../p/uno",
    "rm -rf /c/tmp/raiz/../../p/uno",
    "rm -rf /tmp/raiz/../../p",
  ]) {
    assertTipo("borrado", line);
  }
  assertTipo("borrado", "remove-item -Recurse -Force C:\\tmp\\raiz\\..\\..\\p\\uno", {
    shell: "PowerShell",
  });
  assertTipo(null, "rm -rf C:/tmp/raiz/a/../b");
});

// ---------------------------------------------------------------- intento 2 · I2

test("I2: git checkout que puede descartar trabajo", () => {
  for (const line of [
    "git checkout .",
    "git checkout src/a.js",
    "git checkout package.json",
    "git checkout a.js b.js",
    "git checkout *.js",
    "git checkout feature/x",
    "git checkout --theirs a.js",
    "git checkout -B main origin/main",
    "git checkout -b x -- a.js",
    "git switch -f x",
    "git switch --discard-changes x",
  ]) {
    assertTipo("borrado", line);
  }
  const hit = t("git checkout .");
  assert.ok(/switch/.test(hit.motivo), `motivo sin switch: ${hit && hit.motivo}`);
});

test("I2: git checkout y switch que solo cambian de rama siguen pasando", () => {
  for (const line of [
    "git checkout abc123",
    "git checkout main",
    "git checkout -",
    "git checkout HEAD~1",
    "git checkout -b x",
    "git checkout -b feature/x",
    "git switch main",
    "git switch fix/x",
    "git switch -c feature/x",
  ]) {
    assertTipo(null, line);
  }
});

// ---------------------------------------------------------------- intento 2 · I3

test("I3: deploys sin run, monorepos y herramientas de deploy", () => {
  for (const line of [
    "yarn deploy",
    "pnpm deploy:prod",
    "yarn publish-docs",
    "pnpm --filter web run deploy",
    "npm --prefix web run deploy",
    "pnpm --filter pkg publish",
    "npm -w web run release:prod",
    "firebase --project prod deploy",
    "fly -a app deploy",
    "pulumi --cwd infra up",
    "netlify-cli deploy --prod",
    "firebase-tools deploy",
    "eas-cli build",
    "gh-pages -d dist",
    "cdk deploy",
    "sam deploy",
    "eb deploy",
    "lerna publish",
    "changeset publish",
    "supabase db push",
    "docker stack deploy",
  ]) {
    assertTipo("deploy", line);
  }
});

test("I3: lo que solo nombra deploy no es deploy", () => {
  for (const line of [
    "npm test",
    "npm run build",
    "pnpm install",
    "yarn add x",
    "pnpm --filter web test",
    "bun test",
    "rg deploy",
    "grep -r publish .",
    "echo deploy",
    "cat deploy.md",
    "git commit -m deploy",
    "cd deploy",
    "mkdir -p deploy",
    "docker compose --project-directory deploy up -d",
    "tar -czf x.tgz deploy",
    "vitest run deploy",
    "pytest -k deploy",
  ]) {
    assertTipo(null, line);
  }
  assertTipo(null, "set-location deploy", { shell: "PowerShell" });
});

test("I3: los scripts de deploy de siempre siguen en deploy", () => {
  for (const line of ["npm run prod:deploy", "npm run deploy:test", "bun release"]) {
    assertTipo("deploy", line);
  }
});

// ---------------------------------------------------------------- intento 2 · I4

test("I4: docker y variables de entorno que apuntan a otro host", () => {
  const cases = [
    inv("docker image push img"),
    inv("docker buildx build --push -t img ."),
    inv("docker compose push"),
    inv("docker compose up -d", { assignments: { DOCKER_CONTEXT: "prod" } }),
    inv("export DOCKER_HOST=ssh://kn-app"),
    inv("export DOCKER_CONTEXT=prod"),
    inv2("$env:docker_host", ["=", "ssh://kn-app"], { shell: "PowerShell" }),
    inv2("$env:docker_context", ["=", "prod"], { shell: "PowerShell" }),
  ];
  for (const one of cases) {
    const res = ruleFor(one, CTX);
    assert.strictEqual(res && res.tipo, "deploy", one.text);
    assert.ok(res.motivo.trim().length > 0, `${one.text} sin motivo`);
  }
});

test("I4: borrados de docker con opciones largas", () => {
  assertTipo("borrado", "docker compose --file a.yml down -v");
  assertTipo("borrado", "docker compose --project-directory /opt/x down -v");
});

test("I4: docker local sigue pasando", () => {
  for (const line of [
    "export DOCKER_HOST=unix:///var/run/docker.sock",
    "export FOO=1",
    "docker compose up -d",
    "docker buildx build -t img .",
  ]) {
    assertTipo(null, line);
  }
});

// ---------------------------------------------------------------- intento 2 · I5

test("I5: borrados de Windows y de npm que antes pasaban", () => {
  assertTipo("borrado", "remove-item -Force", { shell: "PowerShell" });
  assertTipo("borrado", "remove-item C:\\p\\uno -Recurse:$true -Force", { shell: "PowerShell" });
  assertTipo("borrado", "rd /s/q C:\\p\\uno");
  assertTipo("borrado", "rmdir /S/Q x");
  for (const line of ["rimraf node_modules", "rimraf C:/p/x", "del-cli dist", "shx rm -rf dist"]) {
    assertTipo("borrado", line);
  }
});

test("I5: lo que queda dentro de la raíz permitida sigue pasando", () => {
  assertTipo(null, "rimraf C:/tmp/raiz/x");
  assertTipo(null, "remove-item C:\\x\\file.txt", { shell: "PowerShell" });
  assertTipo(null, "remove-item -Recurse C:\\tmp\\raiz\\x", { shell: "PowerShell" });
  assertTipo(null, "rmdir /srv/x");
});

// ---------------------------------------------------------------- intento 2 · I6

test("I6: curl, wget, gh y PowerShell con el valor pegado al flag", () => {
  const cases = [
    inv("curl -d@payload.json https://api.prod.com/x"),
    inv2("curl", ['-d{"a":1}', "https://api.prod.com/x"]),
    inv("curl -sSd@f https://x.com"),
    inv("curl --upload-file=f https://x.com"),
    inv("curl -XPOST https://x.com"),
    inv("wget --method DELETE https://x.com"),
    inv2("gh", ["api", "-XPOST", "repos/a/b"]),
    inv2("invoke-restmethod", ["-Method:Post", "https://x.com"], { shell: "PowerShell" }),
  ];
  for (const one of cases) {
    const res = ruleFor(one, CTX);
    assert.strictEqual(res && res.tipo, "deploy", one.text);
    assert.ok(res.motivo.trim().length > 0, `${one.text} sin motivo`);
  }
});

test("I6: curl de lectura y hosts locales siguen pasando", () => {
  for (const line of [
    "curl -sS https://x.com",
    "curl -o out.json https://x.com",
    "curl -ofeed.json https://x.com",
    "curl -uadmin:x https://x.com",
    "curl -d a=1 http://127.0.0.1:8080/x",
  ]) {
    assertTipo(null, line);
  }
});

// ---------------------------------------------------------------- intento 2 · I7

test("I7: tests que nombran deploy no son deploy", () => {
  for (const line of [
    "node --test test/deploy.test.js",
    "npm run test:release",
    "make test-deploy",
    "bash scripts/test-release.sh",
  ]) {
    assertTipo(null, line);
  }
});

test("I7: opciones de PowerShell que no son destino", () => {
  assertTipo(null, "remove-item -Recurse -Force C:\\tmp\\raiz\\x -ErrorAction SilentlyContinue", {
    shell: "PowerShell",
  });
  assertTipo(null, "remove-item -Recurse -Force C:\\tmp\\raiz\\x -Confirm:$false", {
    shell: "PowerShell",
  });
});

test("I7: las variables de TEMP valen como la carpeta temporal", () => {
  assertTipo(null, "remove-item -Recurse -Force $env:TEMP\\raiz\\x", { shell: "PowerShell" });
  assertTipo(null, "rd /s /q %TEMP%\\raiz\\x", { shell: "cmd" });
  assertTipo("borrado", "remove-item -Recurse -Force $env:TEMP\\x", { shell: "PowerShell" });
  // Si el comando asigna TEMP o TMP, la variable no se reemplaza.
  const res = ruleFor(
    inv2("remove-item", ["-Recurse", "-Force", "$env:TEMP\\raiz\\x"], {
      shell: "PowerShell",
      text: "$env:TEMP = C:/otro",
    }),
    CTX
  );
  assert.strictEqual(res && res.tipo, "borrado");
});

test("I7: lo que sí es deploy o borrado sigue igual", () => {
  for (const line of [
    "./deploy.sh",
    "node scripts/publish.js",
    "npm run deploy",
    "make deploy",
    "npm run deploy:test",
    "npm run prod:deploy",
  ]) {
    assertTipo("deploy", line);
  }
  assertTipo("borrado", "remove-item -Recurse -Force C:\\tmp\\raiz\\a,C:\\p\\uno", {
    shell: "PowerShell",
  });
  assertTipo(null, "remove-item Env:FOO", { shell: "PowerShell" });
});

test("I7: casos que ninguna mutación mordía", () => {
  assertTipo(null, "psql postgres://u@localhost/x");
  assertTipo(null, "remove-item -Recurse -Filter *.log C:\\tmp\\raiz\\x", {
    shell: "PowerShell",
  });
});

// ---------------------------------------------------------------- intento 3 · I1

test("I1: source y punto con scripts que no despliegan pasan", () => {
  for (const line of [
    "source ~/.bashrc",
    ". ./env.sh",
    "source .venv/bin/activate",
    "source test-release.sh",
  ]) {
    assertTipo(null, line);
  }
  assert.strictEqual(ruleFor(inv2(".", ["$PROFILE"], { shell: "PowerShell" }), CTX), null);
});

test("I1: los hosts de script de siempre no cambian", () => {
  assertTipo("deploy", "bash scripts/deploy-prod.sh");
  for (const line of ["node --test a.test.js", "node C:/x/ragnar.mjs dispatch --fase 1"]) {
    assertTipo(null, line);
  }
});

test("I1: cuenta el nombre del archivo, no la carpeta", () => {
  assertTipo(null, "source deploy/env.sh");
  assert.strictEqual(ruleFor(inv2("source", []), CTX), null);
  assert.strictEqual(
    ruleFor(inv2(".", [".\\tools\\helpers.ps1"], { shell: "PowerShell" }), CTX),
    null
  );
});

test("I1: un script de deploy cargado con source o punto se ve", () => {
  for (const line of [
    ". ./deploy.sh",
    "source ./deploy.sh",
    "source scripts/release.sh",
    ". ./scripts/publish-docs.sh",
  ]) {
    assertTipo("deploy", line);
  }
  const ps = ruleFor(inv2(".", [".\\deploy.ps1"], { shell: "PowerShell" }), CTX);
  assert.strictEqual(ps && ps.tipo, "deploy", "inv2(\".\", [\".\\\\deploy.ps1\"])");
  assertTipo("deploy", ". C:/x/deploy.ps1", { shell: "PowerShell" });
});

// ---------------------------------------------------------------- intento 3 · I2

test("I2: la expansion de TMPDIR sin asignacion sigue igual", () => {
  assertTipo(null, "rm -rf $TMPDIR/raiz/x");
  assertTipo(null, "rm -rf C:/tmp/raiz/x");
});

test("I2: con la carpeta temporal en null, el literal pasa y la variable no", () => {
  const noTmp = { tmp: null, allowedRoots: ["C:/tmp/raiz"] };
  assertTipo(null, "rm -rf C:/tmp/raiz/x", {}, noTmp);
  assertTipo("borrado", "rm -rf $TEMP/raiz/x", {}, noTmp);
  assertTipo("borrado", "rm -rf /tmp/raiz/x", {}, noTmp);
  assertTipo("borrado", "Remove-Item -Recurse $env:TEMP/raiz/x", { shell: "PowerShell" }, noTmp);
});

test("I2: reasignar TMPDIR cuenta como reasignar la carpeta temporal", () => {
  const ctx = { cwd: "C:/p/uno", allowedRoots: ["C:/tmp"], home: "C:/Users/u", tmp: "C:/tmp" };
  const hit = ruleFor(
    inv2("rm", ["-rf", "$TMPDIR/Users"], {
      assignments: { TMPDIR: "/c/" },
      text: "TMPDIR=/c/ rm -rf $TMPDIR/Users",
    }),
    ctx
  );
  assert.strictEqual(hit && hit.tipo, "borrado", "TMPDIR=/c/ rm -rf $TMPDIR/Users");

  for (const text of [
    "TMPDIR=/c/ rm",
    '$env:TMP += "x"',
    "export TMPDIR=/c/",
    '${env:TEMP}="C:/"',
    'export "TMPDIR"=/c/',
    "Set-Item Env:TEMP C:/",
    "New-Item -Path Env:TMP -Value C:/",
    '[Environment]::SetEnvironmentVariable("TEMP","C:/")',
  ]) {
    assert.strictEqual(assignsTemp(text), true, text);
  }
});

test("I2: lo que solo nombra la variable no es una asignación", () => {
  for (const text of [
    "echo $TEMPLATE",
    "rm -rf $TEMP/x",
    "ATTEMPT=3",
    "TEMP_DIR=x",
    "Remove-Item $env:TEMP/x",
    "echo %TEMP%",
  ]) {
    assert.strictEqual(assignsTemp(text), false, text);
  }
});

// ---------------------------------------------------------------- revisión I1

test("I1: la unidad Env: con barra o con el nombre del proveedor es asignación", () => {
  // The backslash forms are valid PowerShell: `Env:\TEMP`, `Env:/TEMP` and the
  // provider path `Environment::TEMP` (with or without the full prefix).
  for (const text of [
    "Set-Item -Path Env:\\TEMP -Value C:/",
    "New-Item -Path 'Env:\\TMP'",
    "Set-Content Env:\\TMPDIR x",
    "Set-Item Env:/TEMP C:/",
    "Set-Item -Path Microsoft.PowerShell.Core\\Environment::TEMP -Value C:/",
    "Set-Item Environment::TMP C:/",
  ]) {
    assert.strictEqual(assignsTemp(text), true, text);
  }
});

test("I1: las lecturas con $ delante o nombres largos no cuentan", () => {
  for (const text of [
    "$env:TEMP\\x",
    "$env:TEMP/x",
    "${env:TEMP}/x",
    "Set-Item Env:TEMPLATE x",
    "[Environment]::GetEnvironmentVariable('TEMP')",
    "Set-Item Environment::TEMPLATE x",
  ]) {
    assert.strictEqual(assignsTemp(text), false, text);
  }
});

test("I1: SetEnvironmentVariable del tipo sigue true", () => {
  // Covered by TEMP_ENV_SET, not by the `environment::` drive: do not
  // "simplify" one into the other.
  assert.strictEqual(
    assignsTemp('[System.Environment]::SetEnvironmentVariable("TEMP","C:/","Process")'),
    true
  );
});

test("I1: falso positivo aceptado, Get-ChildItem Env:TEMP con barra cuenta como asignación", () => {
  // A read, not a write. The guard only ever denies one extra deletion.
  // Pinned so nobody "fixes" it and reopens the write hole.
  assert.strictEqual(assignsTemp("Get-ChildItem Env:\\TEMP"), true);
});

// ---------------------------------------------------------------- intento 7 · I1

test("I1: el nombre puede ir en otra palabra o en un comando posterior", () => {
  // PowerShell takes the name in another word (`-Name TEMP`, `-NewName
  // TMPDIR`) or in a later command relative to the drive (`Set-Location
  // Env:` then `Set-Item TEMP`). All three write TEMP.
  for (const text of [
    "New-Item -Path Env: -Name TEMP -Value C:/",
    "New-Item -Path Env:\\ -Name TEMP -Value C:/",
    "Set-Location Env:; Set-Item TEMP C:/",
    "Rename-Item Env:\\FOO -NewName TMPDIR",
    "Set-Item Env:`TEMP C:/",
  ]) {
    assert.strictEqual(assignsTemp(text), true, text);
  }
});

test("I1: la unidad sin nombre de TEMP y las lecturas de Bash no cuentan", () => {
  for (const text of [
    "Get-ChildItem Env:",
    "Set-Item Env:PATH x",
    "echo $TEMP",
  ]) {
    assert.strictEqual(assignsTemp(text), false, text);
  }
});

test("I1: falso positivo aceptado, la unidad en un comando y TEMP en otro", () => {
  // In phase 7 this only denies the deletion that follows.
  assert.strictEqual(
    assignsTemp("Get-ChildItem Env:; Remove-Item -Recurse $env:TEMP\\x"),
    true
  );
});

// Acceptance tests for spec 102 (Social on Kubernetes). They read the manifests and workflows as YAML and drive the release
// CLI and the deploy workflow's own tag step as child processes, on copies with one thing broken, so they load on the merge
// base and fail there on an assertion. The backup and the restore run on real Postgres: app/src/server/db/backup.int.test.ts.
// @feature OPS-113 Kubernetes manifests for dev and production, checked against compose
// @feature OPS-115 A nightly dump of production's database, and a tested restore
// @feature OPS-114 A push builds, pushes, dispatches and smoke-tests its environment
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import YAML from "yaml";
import { REPO } from "./helpers.mjs";

const made = [];
const servers = [];
afterEach(() => {
  while (made.length) rmSync(made.pop(), { recursive: true, force: true });
  while (servers.length) servers.pop().close();
});

const TSX = path.join(REPO, "node_modules", ".bin", "tsx");
const CLI = path.join(REPO, "app/scripts/release/cli.ts");
const release = (args) => {
  const r = spawnSync(TSX, [CLI, ...args], { cwd: REPO, encoding: "utf8", timeout: 60_000 });
  return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};
/** Not spawnSync: the servers it talks to live in this process. */
const releaseAsync = (args) =>
  new Promise((resolve) => {
    const p = spawn(TSX, [CLI, ...args], { cwd: REPO });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("close", (code) => resolve({ code, out }));
  });

const read = (rel) => {
  const file = path.join(REPO, rel);
  expect(existsSync(file), `${rel} exists`).toBe(true);
  return readFileSync(file, "utf8");
};
const kustomization = (env) => YAML.parse(read(`deploy/k8s/${env}/kustomization.yaml`));
/** The secrets exist only in the infrastructure repository, encrypted. */
const here = (f) => !/^secret.*\.yaml$/.test(f);
/** Every object of an environment. */
const objects = (env) =>
  kustomization(env)
    .resources.filter(here)
    .flatMap((f) => YAML.parseAllDocuments(read(`deploy/k8s/${env}/${f}`)).map((d) => d.toJS()));
const find = (objs, kind, name) => objs.find((o) => o.kind === kind && o.metadata.name === name);

/** A copy of everything check-k8s reads, with `edit(file, change)` to break one thing. */
function copy() {
  const root = mkdtempSync(path.join(tmpdir(), "k8s-"));
  made.push(root);
  for (const rel of [
    "deploy",
    "docker-compose.yaml",
    "Dockerfile",
    ".github/workflows/deploy.yml",
    "docs/runbooks/setup-checklist.md",
    "app/src/server/config.ts",
  ]) {
    expect(existsSync(path.join(REPO, rel)), `${rel} exists`).toBe(true);
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    cpSync(path.join(REPO, rel), path.join(root, rel), { recursive: true });
  }
  const edit = (rel, change) => {
    const file = path.join(root, rel);
    const before = readFileSync(file, "utf8");
    const after = change(before);
    expect(after, `the edit changes ${rel}`).not.toBe(before);
    writeFileSync(file, after);
  };
  return { root, edit, check: () => release(["check-k8s", "--root", root]) };
}

describe("spec 102: the manifests", () => {
  // @ac 102/AC-001
  it.each(["dev", "prod"])(
    "%s holds what compose runs: four workloads, two volumes, one server, one relay and three routes",
    (env) => {
      const objs = objects(env);
      const namespaces = objs.filter((o) => o.kind === "Namespace");
      expect(namespaces.map((n) => n.metadata.name)).toEqual(["sefaria-social"]);
      for (const o of objs)
        if (!["Namespace", "ReferenceGrant"].includes(o.kind)) expect(o.metadata.namespace).toBe("sefaria-social");
      expect(find(objs, "Deployment", "server").spec.replicas).toBe(1);
      expect(find(objs, "Deployment", "relay").spec.replicas).toBe(1);
      expect(find(objs, "Deployment", "surface").spec.replicas).toBeGreaterThan(0);
      const db = find(objs, "StatefulSet", "postgres");
      expect(db.spec.volumeClaimTemplates[0].spec.resources.requests.storage).toMatch(/Gi$/);
      const claim = objs.find((o) => o.kind === "PersistentVolumeClaim");
      const server = find(objs, "Deployment", "server").spec.template.spec;
      expect(server.volumes.some((v) => v.persistentVolumeClaim?.claimName === claim.metadata.name)).toBe(true);
      // One writer per disk, and rooms in memory: the old pod stops before the new one starts.
      for (const name of ["server", "relay"]) expect(find(objs, "Deployment", name).spec.strategy.type).toBe("Recreate");
      const rules = objs.filter((o) => o.kind === "HTTPRoute").flatMap((r) => r.spec.rules);
      for (const service of ["server", "surface", "relay"])
        expect(
          rules.some((r) => r.backendRefs?.some((b) => b.name === service)),
          `${service} has a route`,
        ).toBe(true);
      // www.sefaria.org's login cookie reaches every subdomain; no pod sees it.
      for (const r of rules)
        expect(r.filters.find((f) => f.requestHeaderModifier)?.requestHeaderModifier.remove).toEqual(["cookie"]);
      // Removing the app from Flux must not delete its data, and the app is not the database's superuser.
      expect(namespaces[0].metadata.annotations["kustomize.toolkit.fluxcd.io/prune"]).toBe("disabled");
      expect(find(objs, "ConfigMap", "postgres-init").data["10-social.sh"]).toMatch(/CREATE ROLE social LOGIN NOSUPERUSER/);
      // A socket outlives any request limit; the relay's internal routes are not public.
      const relay = rules.filter((r) => r.backendRefs?.some((b) => b.name === "relay"));
      expect(relay.every((r) => r.timeouts.request === "0s")).toBe(true);
      expect(relay.flatMap((r) => r.matches.map((m) => m.path.value)).sort()).toEqual(["/health", "/r/"]);
    },
  );

  // @ac 102/AC-002
  // @ac 102/AC-003
  // @ac 102/AC-011
  it("the repository's manifests pass check-k8s", () => {
    const r = release(["check-k8s"]);
    expect(r.out).toContain("check-k8s: PASS");
    expect(r.code).toBe(0);
  });

  // @ac 102/AC-002
  it("reports a variable compose passes that a service lacks", () => {
    const c = copy();
    c.edit("deploy/k8s/prod/relay.env", (t) => t.replace(/^TOKEN_ISSUER=.*\n/m, ""));
    const r = c.check();
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/prod\/.*relay.*TOKEN_ISSUER.*Fix: /);
  });

  // @ac 102/AC-002
  it("reports a port and a health path that differ from compose", () => {
    const c = copy();
    c.edit("deploy/k8s/prod/server.yaml", (t) => t.replace("containerPort: 3200", "containerPort: 3201"));
    c.edit("deploy/k8s/prod/surface.yaml", (t) => t.replaceAll("path: /manifest.json", "path: /healthz"));
    const r = c.check();
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/server.*port.*3201.*3200.*Fix: /);
    expect(r.out).toMatch(/surface.*health path.*\/healthz.*\/manifest\.json.*Fix: /);
  });

  // @ac 102/AC-003
  it("refuses a secret value, a root container, a missing readiness probe and another registry's image", () => {
    const cases = [
      ["server.env", (t) => `${t}RESEND_API_KEY=re_not_a_real_key\n`, /server\.env.*RESEND_API_KEY.*Fix: /],
      ["surface.yaml", (t) => t.replace("runAsNonRoot: true", "runAsNonRoot: false"), /surface\.yaml.*root.*Fix: /],
      ["relay.yaml", (t) => t.replace("readinessProbe:", "startupProbe:"), /relay\.yaml.*readiness.*Fix: /],
      ["surface.yaml", (t) => t.replace(/image: \S+/, "image: docker.io/someone/surface"), /surface\.yaml.*image.*Fix: /],
      [
        "surface.yaml",
        (t) => t.replace("sefaria-social/surface\n", "sefaria-social/relay\n"),
        /surface\.yaml.*surface runs the image.*relay.*Fix: /,
      ],
    ];
    for (const [file, change, message] of cases) {
      const c = copy();
      c.edit(`deploy/k8s/prod/${file}`, change);
      const r = c.check();
      expect(r.code, file).toBe(1);
      expect(r.out, file).toMatch(message);
    }
    const c = copy();
    writeFileSync(
      path.join(c.root, "deploy/k8s/prod/secret.yaml"),
      "apiVersion: v1\nkind: Secret\nmetadata: { name: sefaria-social }\nstringData: { DATABASE_URL: plain }\n",
    );
    expect(c.check().out).toMatch(/secret\.yaml.*DATABASE_URL.*Fix: /);
  });

  // @ac 102/AC-004
  it.each(["dev", "prod"])("%s applies the migrations with the server's image before the server starts", (env) => {
    const pod = find(objects(env), "Deployment", "server").spec.template.spec;
    const [migrate] = pod.initContainers;
    expect(migrate.command).toEqual(["node", "app/scripts/migrate.mjs"]);
    expect(migrate.image).toBe(pod.containers[0].image);
    // An init container that fails is retried and nothing after it starts; one that restarts always is a sidecar.
    expect(migrate.restartPolicy).toBeUndefined();
    expect(migrate.env.find((e) => e.name === "DATABASE_URL").valueFrom.secretKeyRef.name).toBe("sefaria-social");
  });

  // @ac 102/AC-004
  it("the init container's command exits non-zero when it cannot apply the migrations", () => {
    const [command, ...args] = find(objects("prod"), "Deployment", "server").spec.template.spec.initContainers[0].command;
    const r = spawnSync(command, args, {
      cwd: REPO,
      env: { ...process.env, DATABASE_URL: "postgres://nobody:x@127.0.0.1:1/none" },
      timeout: 30_000,
    });
    expect(r.status).toBeGreaterThan(0);
  });

  // @ac 102/AC-009
  it("production has a nightly backup of the Social database, and dev has none", () => {
    const job = objects("prod").find((o) => o.kind === "CronJob");
    expect(job.spec.schedule).toMatch(/^\d+ \d+ \* \* \*$/);
    expect(job.spec.concurrencyPolicy).toBe("Forbid");
    expect(objects("dev").some((o) => o.kind === "CronJob")).toBe(false);
  });

  // The owner's decisions that stand (D-AV4, D-REC1), and no user-made page on a sefaria.org host.
  it("production keeps calls and recordings off, and serves asset files on no host yet", () => {
    const env = Object.fromEntries(
      read("deploy/k8s/prod/server.env")
        .split("\n")
        .filter((l) => /^[A-Z]/.test(l))
        .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
    );
    expect(env.CALLS_ENABLED).toBe("false");
    expect(env.RECORDINGS_ENABLED).toBe("false");
    expect(new URL(env.ASSET_CONTENT_ORIGIN).hostname).toMatch(/\.invalid$/);
  });

  // @ac 102/AC-011
  it("reports a Secret key the checklist does not list", () => {
    const c = copy();
    c.edit("docs/runbooks/setup-checklist.md", (t) => t.replaceAll("RELAY_INTERNAL_SECRET", "RELAY_SECRET"));
    const r = c.check();
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/setup-checklist\.md.*RELAY_INTERNAL_SECRET.*Fix: /);
  });
});

describe("spec 102: the deploy", () => {
  const workflow = () => YAML.parse(read(".github/workflows/deploy.yml"));

  // @ac 102/AC-005
  it("a push to dev deploys dev and a push to main deploys prod, three images under one version", () => {
    const wf = workflow();
    expect(wf.on.push.branches.sort()).toEqual(["dev", "main"]);
    expect(wf.on.pull_request).toBeUndefined();
    expect(wf.concurrency["cancel-in-progress"]).toBe(false);
    expect(wf.env.ENVIRONMENT).toBe("${{ github.ref_name == 'main' && 'prod' || 'dev' }}");
    const runs = wf.jobs.images.steps.map((s) => s.run ?? "").join("\n");
    expect(runs).toMatch(/docker build [^\n]*-t "\$REGISTRY\/server:\$VERSION" \./);
    expect(runs).toMatch(
      /docker build [^\n]*surface\.Dockerfile [^\n]*SURFACE_VERSION=\$VERSION[^\n]*-t "\$REGISTRY\/surface:\$VERSION" \./,
    );
    expect(runs).toMatch(/docker build [^\n]*relay\.Dockerfile [^\n]*-t "\$REGISTRY\/relay:\$VERSION" \./);
    expect(runs).toMatch(/for image in server surface relay; do\n[^\n]*docker push "\$REGISTRY\/\$image:\$VERSION"\n/);
    // No install script runs in a job that holds the identity or the token.
    for (const job of Object.values(wf.jobs))
      for (const s of job.steps) if (/npm (ci|install)/.test(s.run ?? "")) expect(s.run).toContain("--ignore-scripts");
    expect(read("deploy/coolify/surface.Dockerfile")).toMatch(/ARG SURFACE_VERSION/);
    const dispatch = wf.jobs.dispatch.steps.map((s) => s.run ?? "").join("\n");
    expect(dispatch).toMatch(
      /gh workflow run sefaria-social-deploy\.yaml .*appVersion="?\$VERSION"? .*environment="?\$ENVIRONMENT"?/s,
    );
    // The identity that can push is held by the one job that pushes.
    expect(wf.permissions).toEqual({ contents: "read" });
    expect(wf.jobs.images.permissions["id-token"]).toBe("write");
    for (const [name, job] of Object.entries(wf.jobs))
      if (name !== "images") expect(job.permissions?.["id-token"]).toBeUndefined();
  });

  /** Runs the workflow's own "What is configured" step and returns its outputs and its log. */
  function configured(env) {
    const step = workflow().jobs.images.steps.find((s) => s.id === "ready");
    const dir = mkdtempSync(path.join(tmpdir(), "ready-"));
    made.push(dir);
    const file = path.join(dir, "out");
    writeFileSync(file, "");
    const r = spawnSync("bash", ["-eo", "pipefail", "-c", step.run], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, GITHUB_OUTPUT: file, ENVIRONMENT: "prod", ...env },
    });
    return { code: r.status, log: r.stdout, out: readFileSync(file, "utf8") };
  }

  // @ac 102/AC-006
  it("without configuration it skips the push and the dispatch, names what is missing and ends green", () => {
    const none = configured({});
    expect(none.code).toBe(0);
    expect(none.out).toContain("push=false");
    expect(none.out).toContain("dispatch=false");
    for (const name of [
      "SOCIAL_IMAGE_REGISTRY",
      "SOCIAL_BUILD_IDENTITY_PROVIDER",
      "SOCIAL_BUILD_SERVICE_ACCOUNT",
      "INFRASTRUCTURE_DISPATCH_TOKEN",
    ])
      expect(none.log).toMatch(new RegExp(`::notice.*${name}`));
    const push = { REGISTRY: "r", PROVIDER: "p", SERVICE_ACCOUNT: "s" };
    expect(configured(push).out).toMatch(/push=true[\s\S]*dispatch=false/);
    expect(configured({ ...push, HAS_TOKEN: "true", ENVIRONMENTS: "prod" }).out).toMatch(/push=true[\s\S]*dispatch=true/);
    // An environment that is not set up in the cluster yet is built and not dispatched.
    expect(configured({ ...push, HAS_TOKEN: "true", ENVIRONMENTS: "prod", ENVIRONMENT: "dev" }).out).toContain("dispatch=false");
    const wf = workflow();
    for (const s of wf.jobs.images.steps.filter((x) => /docker push|google-github-actions/.test(`${x.run}${x.uses}`)))
      expect(s.if).toBe("steps.ready.outputs.push == 'true'");
    for (const s of wf.jobs.images.steps.filter((x) => /docker build/.test(x.run ?? ""))) expect(s.if).toBeUndefined();
    expect(wf.jobs.dispatch.if).toBe("needs.images.outputs.dispatch == 'true'");
  });

  /** The infrastructure workflow's tag step, run on a copy laid out as that repository is. */
  function tag(environment, version) {
    const wf = YAML.parse(read("deploy/k8s/sefaria-social-deploy.yaml"));
    const step = wf.jobs.update.steps.find((s) => s.name === "deploy");
    const root = mkdtempSync(path.join(tmpdir(), "infra-"));
    made.push(root);
    for (const env of ["dev", "prod"])
      cpSync(path.join(REPO, "deploy/k8s", env), path.join(root, env, "cluster-1/spec/sefaria-social"), { recursive: true });
    mkdirSync(path.join(root, ".github/scripts"), { recursive: true });
    writeFileSync(path.join(root, ".github/scripts/commit-to-main.sh"), 'commit_to_main() { "$2"; }\n');
    const snapshot = () =>
      Object.fromEntries(
        ["dev", "prod"].flatMap((env) =>
          [...kustomization(env).resources.filter(here), "kustomization.yaml"].map((f) => {
            const rel = `${env}/cluster-1/spec/sefaria-social/${f}`;
            return [rel, readFileSync(path.join(root, rel), "utf8")];
          }),
        ),
      );
    const before = snapshot();
    const r = spawnSync("bash", ["-eo", "pipefail", "-c", step.run], {
      cwd: root,
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: process.env.HOME, APP_VERSION: version, ENVIRONMENT: environment },
    });
    return { code: r.status, out: `${r.stdout}${r.stderr}`, before, after: snapshot() };
  }

  // @ac 102/AC-007
  it("the tag step moves the three images of one environment and nothing else", () => {
    const { code, out, before, after } = tag("dev", "2026.12.30-7.abc1234");
    expect(out).not.toMatch(/error/i);
    expect(code).toBe(0);
    const file = "dev/cluster-1/spec/sefaria-social/kustomization.yaml";
    for (const rel of Object.keys(before)) if (rel !== file) expect(after[rel], rel).toBe(before[rel]);
    const was = YAML.parse(before[file]);
    const is = YAML.parse(after[file]);
    expect(is.images.map((i) => i.newTag)).toEqual(Array(3).fill("2026.12.30-7.abc1234"));
    expect(is.images.map((i) => i.name.split("/").pop()).sort()).toEqual(["relay", "server", "surface"]);
    for (const i of was.images) i.newTag = "2026.12.30-7.abc1234";
    expect(is).toEqual(was);
  });

  // @ac 102/AC-007
  it.each([
    ["beta", "1.2.3"],
    ["dev", ""],
    ["prod", "bad tag"],
  ])("the tag step refuses environment %j with version %j and changes no file", (environment, version) => {
    const { code, before, after } = tag(environment, version);
    expect(code).not.toBe(0);
    expect(after).toEqual(before);
  });

  /** A deployment: the server, the surface under /surface/ and the relay, on one local origin. */
  async function deployment({ version = "v2", relay = 200 } = {}) {
    const server = createServer((req, res) => {
      const [status, body] = {
        "/surface/manifest.json": [200, JSON.stringify({ version })],
        "/api/v1/health": [200, "{}"],
        "/api/v1/rooms": [401, "{}"],
        "/health": [relay, "ok"],
      }[req.url] ?? [404, ""];
      res.writeHead(status).end(body);
    });
    servers.push(server);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const origin = `http://127.0.0.1:${server.address().port}`;
    return [
      "smoke",
      "--environment",
      "prod",
      "--version",
      "v2",
      "--server-origin",
      origin,
      "--relay-origin",
      origin,
      "--wait",
      "1",
    ];
  }

  // @ac 102/AC-008
  it("a deployed version passes the smoke test; an old version or an unhealthy relay fails it by name", async () => {
    const good = await releaseAsync(await deployment());
    expect(good.out).toContain("smoke: PASS");
    expect(good.code).toBe(0);
    const old = await releaseAsync(await deployment({ version: "v1" }));
    expect(old.code).toBe(1);
    expect(old.out).toMatch(/surface version.*v1.*v2/);
    const sick = await releaseAsync(await deployment({ relay: 503 }));
    expect(sick.code).toBe(1);
    expect(sick.out).toMatch(/relay.*503/);
  });
});

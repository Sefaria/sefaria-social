// `release check-k8s` (spec 102): the Kubernetes manifests under deploy/k8s/<env> against what compose runs, the server's
// configuration and the setup checklist. It reads files only; it needs no cluster and no kubectl.
//  - Each compose service has its workload, with the same port, health path and (for Postgres) image, and every variable
//    compose passes to it, from a ConfigMap or a Secret by name.
//  - No secret value, no container that may run as root, no workload without a readiness probe, no image from elsewhere.
//  - Everything a person must create (Secret keys, hostnames, registry repositories, workflow settings) is on the checklist.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import YAML from "yaml";

export const K8S_ENVIRONMENTS = ["dev", "prod"] as const;
export type K8sEnvironment = (typeof K8S_ENVIRONMENTS)[number];
export const REGISTRY = "us-east1-docker.pkg.dev/production-deployment/sefaria-social";
const CHECKLIST = "docs/runbooks/setup-checklist.md";
const WORKFLOW = ".github/workflows/deploy.yml";

/** Compose's service names and the workloads that run them. */
const WORKLOADS = { app: "server", surface: "surface", relay: "relay", postgres: "postgres" } as const;
/** The Dockerfiles whose HEALTHCHECK names each service's health path. */
const DOCKERFILES: Record<string, string> = {
  server: "Dockerfile",
  surface: "deploy/coolify/surface.Dockerfile",
  relay: "deploy/coolify/relay.Dockerfile",
};
const SECRETISH = /(PASSWORD|SECRET|TOKEN|KEY)$/;

interface EnvVar {
  name: string;
  value?: string;
  valueFrom?: { secretKeyRef?: { name: string; key: string }; configMapKeyRef?: { name: string; key: string } };
}
interface Probe {
  httpGet?: { path: string; port: number };
  exec?: { command: string[] };
}
interface Container {
  name: string;
  image: string;
  ports?: { containerPort: number }[];
  env?: EnvVar[];
  envFrom?: { configMapRef?: { name: string } }[];
  readinessProbe?: Probe;
  securityContext?: { runAsNonRoot?: boolean; runAsUser?: number };
}
interface PodSpec {
  securityContext?: { runAsNonRoot?: boolean; runAsUser?: number };
  initContainers?: Container[];
  containers: Container[];
}
interface K8sObject {
  kind: string;
  metadata: { name: string };
  data?: Record<string, string>;
  stringData?: Record<string, string>;
  spec?: {
    template?: { spec: PodSpec };
    jobTemplate?: { spec: { template: { spec: PodSpec } } };
    hostnames?: string[];
    rules?: { backendRefs?: { name: string }[] }[];
  };
}
interface Manifests {
  objects: { file: string; object: K8sObject }[];
  /** Generated ConfigMaps: name -> its file and its variables. */
  configMaps: Map<string, { file: string; vars: Map<string, string> }>;
  images: { name: string; newTag?: string }[];
}

const isSecretFile = (f: string) => /^secret.*\.yaml$/.test(f);

function parseEnvFile(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split("\n")) {
    if (!line.trim() || line.startsWith("#")) continue;
    const at = line.indexOf("=");
    out.set(line.slice(0, at), line.slice(at + 1));
  }
  return out;
}

export function loadManifests(root: string, env: K8sEnvironment): Manifests {
  const dir = `deploy/k8s/${env}`;
  const text = (f: string) => readFileSync(path.join(root, dir, f), "utf8");
  const k = YAML.parse(text("kustomization.yaml")) as {
    resources: string[];
    configMapGenerator?: { name: string; envs: string[] }[];
    images?: { name: string; newTag?: string }[];
  };
  // The encrypted secrets are only in the infrastructure repository; one that is here is read, and checked.
  const files = [...new Set([...k.resources, "secret.yaml"])].filter(
    (f) => !isSecretFile(f) || existsSync(path.join(root, dir, f)),
  );
  return {
    objects: files.flatMap((f) =>
      YAML.parseAllDocuments(text(f)).map((d) => ({ file: `${dir}/${f}`, object: d.toJS() as K8sObject })),
    ),
    configMaps: new Map(
      (k.configMapGenerator ?? []).map((g) => [
        g.name,
        { file: `${dir}/${g.envs[0]!}`, vars: new Map(g.envs.flatMap((f) => [...parseEnvFile(text(f))])) },
      ]),
    ),
    images: k.images ?? [],
  };
}

const podOf = (o: K8sObject) => o.spec?.template?.spec ?? o.spec?.jobTemplate?.spec.template.spec;

/** The public origin of each routed service, from the HTTPRoutes. */
export function routeOrigins(root: string, env: K8sEnvironment): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { object } of loadManifests(root, env).objects)
    if (object.kind === "HTTPRoute")
      for (const rule of object.spec?.rules ?? [])
        for (const b of rule.backendRefs ?? []) out[b.name] = `https://${object.spec!.hostnames![0]}`;
  return out;
}

function checkEnvironment(root: string, env: K8sEnvironment): string[] {
  const problems: string[] = [];
  const say = (where: string, what: string, fix: string) => problems.push(`${where}: ${what} Fix: ${fix}`);
  const text = (f: string) => readFileSync(path.join(root, f), "utf8");
  const m = loadManifests(root, env);
  const compose = YAML.parse(text("docker-compose.yaml")) as {
    services: Record<string, { image?: string; expose?: string[]; environment?: Record<string, string> }>;
  };
  const dir = `deploy/k8s/${env}`;

  // Everything compose runs, as compose runs it.
  for (const [service, name] of Object.entries(WORKLOADS)) {
    const wanted = compose.services[service]!;
    const kind = name === "postgres" ? "StatefulSet" : "Deployment";
    const found = m.objects.find((o) => o.object.kind === kind && o.object.metadata.name === name);
    const main = found && podOf(found.object)!.containers[0]!;
    if (!found || !main) {
      say(dir, `there is no ${kind} "${name}" for compose's ${service}.`, `add it, and its file to ${dir}/kustomization.yaml.`);
      continue;
    }
    const at = found.file;
    const vars = new Set((main.env ?? []).filter((e) => e.valueFrom).map((e) => e.name));
    for (const from of main.envFrom ?? []) {
      const map = m.configMaps.get(from.configMapRef?.name ?? "");
      if (map) for (const v of map.vars.keys()) vars.add(v);
      else
        say(at, `${name} reads a ConfigMap that is not generated.`, `add it to configMapGenerator in ${dir}/kustomization.yaml.`);
    }
    for (const v of Object.keys(wanted.environment ?? {}))
      if (!v.startsWith("SERVICE_URL_") && !vars.has(v))
        say(
          at,
          `${name} lacks ${v}, which compose passes to ${service}.`,
          SECRETISH.test(v) ? `add it to env from the Secret.` : `add it to ${dir}/${name}.env (empty means unset).`,
        );
    const port = main.ports?.[0]?.containerPort;
    const wantedPort = Number(wanted.expose?.[0] ?? 5432);
    if (port !== wantedPort)
      say(at, `${name}'s port is ${port}; compose's is ${wantedPort}.`, `set containerPort: ${wantedPort}.`);
    if (name === "postgres") {
      if (main.image !== wanted.image)
        say(at, `the image is ${main.image}; compose's is ${wanted.image}.`, `use compose's image.`);
      if (!main.readinessProbe?.exec?.command.join(" ").includes("pg_isready"))
        say(at, `postgres has no pg_isready readiness probe.`, `add one, as compose's healthcheck has.`);
      continue;
    }
    const health = text(DOCKERFILES[name]!).match(/HEALTHCHECK[\s\S]*?(\/[\w/.-]*(?:health|manifest\.json))/)?.[1];
    const probe = main.readinessProbe?.httpGet?.path;
    if (probe && probe !== health)
      say(at, `${name}'s health path is ${probe}; the image's is ${health}.`, `probe ${health} in readinessProbe.`);
    if (main.image !== `${REGISTRY}/${name}`)
      say(at, `${name} runs the image ${main.image}.`, `use ${REGISTRY}/${name}, with no tag.`);
    const image = m.images.find((i) => i.name === `${REGISTRY}/${name}`);
    if (!image?.newTag) say(`${dir}/kustomization.yaml`, `there is no tag for ${REGISTRY}/${name}.`, `add it under images.`);
  }

  // Nothing unsafe, in any object.
  const dbImage = compose.services.postgres!.image!;
  for (const { file, object } of m.objects) {
    if (object.kind === "Secret")
      for (const [key, value] of Object.entries({ ...object.data, ...object.stringData }))
        if (!String(value).startsWith("ENC["))
          say(
            file,
            `${key} is a secret value in the clear.`,
            `encrypt the file with sops, in the infrastructure repository only.`,
          );
    const pod = podOf(object);
    if (!pod) continue;
    const containers = [...(pod.initContainers ?? []), ...pod.containers];
    for (const c of containers) {
      const nonRoot = c.securityContext?.runAsNonRoot ?? pod.securityContext?.runAsNonRoot;
      const user = c.securityContext?.runAsUser ?? pod.securityContext?.runAsUser;
      if (nonRoot !== true || !user)
        say(file, `${c.name} may run as root.`, `set runAsNonRoot: true and a runAsUser that is not 0.`);
      if (c.image !== dbImage && !Object.values(WORKLOADS).some((w) => w !== "postgres" && c.image === `${REGISTRY}/${w}`))
        say(
          file,
          `${c.name}'s image ${c.image} is not Social's own or compose's Postgres.`,
          `use ${REGISTRY}/<service>, with no tag.`,
        );
      for (const e of c.env ?? [])
        if (e.value !== undefined && SECRETISH.test(e.name))
          say(file, `${e.name} has its value written in.`, `take it from the Secret with secretKeyRef.`);
    }
    if (object.kind !== "CronJob")
      for (const c of pod.containers)
        if (!c.readinessProbe) say(file, `${c.name} has no readiness probe.`, `add a readinessProbe.`);
  }
  for (const { file, vars } of m.configMaps.values())
    for (const [name] of vars)
      if (SECRETISH.test(name))
        say(file, `${name} is a secret in a ConfigMap.`, `move it to the Secret and read it with secretKeyRef.`);

  // A setting the server does not read is a typing mistake.
  const known = new Set([...text("app/src/server/config.ts").matchAll(/^ {2}([A-Z][A-Z0-9_]+): z\./gm)].map((x) => x[1]));
  const server = m.configMaps.get("server");
  for (const name of server?.vars.keys() ?? [])
    if (!known.has(name)) say(server!.file, `the server reads no ${name}.`, `use a name from app/src/server/config.ts.`);

  // Every human step is written down.
  const checklist = text(CHECKLIST);
  const needs = new Map<string, string>();
  for (const { file, object } of m.objects) {
    for (const c of [...(podOf(object)?.initContainers ?? []), ...(podOf(object)?.containers ?? [])])
      for (const e of c.env ?? [])
        if (e.valueFrom?.secretKeyRef) needs.set(e.valueFrom.secretKeyRef.key, `the Secret key in ${file}`);
    for (const h of object.spec?.hostnames ?? []) needs.set(h, `the hostname in ${file}`);
  }
  needs.set(REGISTRY, `the image registry`);
  for (const [, name] of text(WORKFLOW).matchAll(/\b(?:vars|secrets)\.([A-Z][A-Z0-9_]+)/g))
    needs.set(name!, `a setting of ${WORKFLOW}`);
  for (const [name, what] of needs)
    if (!new RegExp(`(?<![\\w.-])${name.replaceAll(".", "\\.")}(?![\\w-])`).test(checklist))
      say(CHECKLIST, `${name} (${what}) is not listed.`, `add the step that creates it.`);
  return problems;
}

/** Problems with every environment's manifests; [] when they are right. */
export function checkK8s(root: string): string[] {
  return [...new Set(K8S_ENVIRONMENTS.flatMap((env) => checkEnvironment(root, env)))];
}

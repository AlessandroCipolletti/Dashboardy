#!/usr/bin/env node
/**
 * Dashboardy production deploy on Railway.
 * Commands: deploy | wake | hibernate | dns
 *
 * Reads secrets from .env.prod and never prints their values.
 * Copies the local Filevora package into vendor/filevora for the upload, then deletes it.
 */
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const config = JSON.parse(
  fs.readFileSync(path.join(repoRoot, "infra/railway/services.json"), "utf8"),
)
const vendorDir = path.join(repoRoot, "vendor/filevora")
const secretKeys = [
  "FILEVORA_SIGNING_SECRET",
  "FILEVORA_GEMINI_API_KEY",
  "FILEVORA_DESCRIBE_ASSETS",
  "FILEVORA_GEMINI_MODEL",
  "FILEVORA_EMBEDDING_MODEL",
  "FILEVORA_EMBEDDING_DIMENSIONS",
  "FILEVORA_SEMANTIC_SEARCH_MIN_SCORE",
  "FILEVORA_SEMANTIC_SEARCH_MAX_RESULTS",
  "FILEVORA_DEFAULT_VISIBILITY",
  "FILEVORA_DELIVERY_URL_CACHE_ENABLED",
  "FILEVORA_DELIVERY_URL_CACHE_TTL_SECONDS",
  "FILES_DEFAULT_PRESET",
  "FILES_THUMBNAIL_WIDTH",
  "FILES_ALLOWED_MIME_TYPES",
  "FILES_MAX_FILE_BYTES",
  "FILES_ALLOW_PUBLIC_FILES",
  "RATE_LIMIT_CREATE_PER_HOUR",
]

function run(args, { allowFail = false, input } = {}) {
  const result = spawnSync("railway", args, {
    cwd: repoRoot,
    encoding: "utf8",
    input,
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.status !== 0 && !allowFail) {
    const detail = `${result.stdout || ""}\n${result.stderr || ""}`.trim()
    throw new Error(`railway ${args.join(" ")} failed (${result.status})\n${detail}`)
  }
  return result
}

function railwayJson(args) {
  const result = run([...args, "--json"])
  const text = (result.stdout || "").trim()
  const objectAt = text.indexOf("{")
  const arrayAt = text.indexOf("[")
  const start =
    objectAt === -1 ? arrayAt : arrayAt === -1 ? objectAt : Math.min(objectAt, arrayAt)
  return JSON.parse(text.slice(start))
}

function gql(query, variables) {
  const result = spawnSync(
    "railway",
    ["api", "--compact", query, "--variables", JSON.stringify(variables ?? {})],
    { cwd: repoRoot, encoding: "utf8" },
  )
  if (result.status !== 0) {
    throw new Error(
      `${result.stdout || ""}\n${result.stderr || ""}`.trim() || "railway api failed",
    )
  }
  const parsed = JSON.parse(result.stdout)
  if (parsed.errors?.length) throw new Error(JSON.stringify(parsed.errors))
  return parsed.data
}

function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {}
  const env = {}
  for (const line of fs.readFileSync(filePath, "utf8").split(/\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    const eq = line.indexOf("=")
    if (eq === -1) continue
    const key = line.slice(0, eq).trim()
    let value = line.slice(eq + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    env[key] = value
  }
  return env
}

function listServices() {
  const listed = railwayJson(["service", "list"])
  if (Array.isArray(listed)) return listed
  return listed.services || listed.edges?.map((edge) => edge.node) || []
}

function environmentId() {
  return railwayJson(["status"]).environments.edges[0].node.id
}

function ensureService(name) {
  const existing = listServices().find((service) => service.name === name)
  if (existing) return existing
  console.log(`Creating service ${name}`)
  run(["add", "--service", name])
  const created = listServices().find((service) => service.name === name)
  if (!created) throw new Error(`Service ${name} was not created`)
  return created
}

function ensureDatabase(kind, name) {
  const existing = listServices().find(
    (service) => service.name === name || service.name.toLowerCase() === kind,
  )
  if (existing) {
    console.log(`Database ${existing.name} already exists`)
    return existing
  }
  console.log(`Provisioning ${kind}`)
  run(["add", "--database", kind, "--service", name])
  return listServices().find(
    (service) => service.name === name || service.name.toLowerCase().startsWith(kind),
  )
}

function ensureBucket(name) {
  const listed = run(["bucket", "list", "--json"], { allowFail: true })
  const text = `${listed.stdout || ""}`
  if (text.includes(name)) {
    console.log(`Bucket ${name} already exists`)
    return
  }
  console.log(`Creating bucket ${name}`)
  run(["bucket", "create", name, "--region", config.bucketRegion])
}

function bucketCredentials(name) {
  const result = run(["bucket", "credentials", "--bucket", name, "--json"])
  const text = result.stdout.trim()
  return JSON.parse(text.slice(text.indexOf("{")))
}

function updateInstance(serviceId, input) {
  gql(
    `mutation($environmentId: String, $serviceId: String!, $input: ServiceInstanceUpdateInput!) {
      serviceInstanceUpdate(environmentId: $environmentId, serviceId: $serviceId, input: $input)
    }`,
    { environmentId: environmentId(), serviceId, input },
  )
}

function setVar(service, key, value) {
  run(["variable", "set", "--service", service, "--skip-deploys", "--stdin", key], {
    input: value,
  })
}

function setVars(service, entries) {
  const names = []
  for (const [key, value] of Object.entries(entries)) {
    if (value === undefined || value === null || value === "") continue
    setVar(service, key, String(value))
    names.push(key)
  }
  console.log(`Setting variables on ${service}: ${names.join(", ")}`)
}

function configureCompute(service) {
  const input = {
    dockerfilePath: service.dockerfile,
    rootDirectory: "/",
    numReplicas: service.replicasWarm,
  }
  if (service.startCommand) input.startCommand = service.startCommand
  if (service.healthcheckPath) {
    input.healthcheckPath = service.healthcheckPath
    input.healthcheckTimeout = 300
  }
  const found = listServices().find((item) => item.name === service.name)
  updateInstance(found.id, input)
}

function ensurePublicDomain(service) {
  const listed = run(["domain", "list", "--service", service.name, "--json"], {
    allowFail: true,
  })
  const text = listed.stdout || ""
  if (text.includes("railway.app")) return
  run(["domain", "--service", service.name], { allowFail: true })
}

function publicHost(prodEnv) {
  const raw = prodEnv.PUBLIC_BASE_URL || ""
  if (!raw) return ""
  try {
    return new URL(raw).hostname
  } catch {
    return ""
  }
}

function syncRuntimeEnv(prodEnv) {
  const missing = ["FILEVORA_SIGNING_SECRET", "FILEVORA_GEMINI_API_KEY"].filter(
    (key) => !prodEnv[key],
  )
  if (missing.length > 0) {
    throw new Error(`Missing ${missing.join(", ")} in .env.prod`)
  }
  const postgresRef = `\${{${config.dataServices.postgres}.DATABASE_URL}}`
  const redisRef = `\${{${config.dataServices.redis}.REDIS_URL}}`
  const assets = bucketCredentials(config.buckets.assets)
  const entries = {
    NODE_ENV: "production",
    FILES_ENV: "production",
    FILES_PROVIDER: "embedded",
    FILES_PROCESSING_MODE: "worker",
    FILES_WORKER_AUTOSPAWN: "false",
    FILEVORA_AUTO_MIGRATE: "false",
    DATABASE_URL: postgresRef,
    FILEVORA_DATABASE_URL: postgresRef,
    REDIS_URL: redisRef,
    FILES_STORAGE_DRIVER: "s3",
    FILES_S3_ENDPOINT: assets.endpoint || assets.url || assets.s3Endpoint,
    FILES_S3_BUCKET:
      assets.bucketName || assets.bucket || assets.name || config.buckets.assets,
    FILES_S3_REGION: assets.region || config.bucketRegion,
    FILES_S3_ACCESS_KEY_ID: assets.accessKeyId || assets.accessKey,
    FILES_S3_SECRET_ACCESS_KEY: assets.secretAccessKey || assets.secretKey,
    FILES_S3_FORCE_PATH_STYLE: "true",
    PUBLIC_BASE_URL: prodEnv.PUBLIC_BASE_URL || "",
  }
  for (const key of secretKeys) {
    if (prodEnv[key]) entries[key] = prodEnv[key]
  }
  for (const service of config.compute) setVars(service.name, entries)
}

function attachCustomDomain(prodEnv) {
  const host = publicHost(prodEnv)
  if (!host) {
    console.log(
      "PUBLIC_BASE_URL is unset. The temporary *.up.railway.app URL stays in use.",
    )
    return
  }
  console.log(`Attaching ${host} to web`)
  run(["domain", host, "--service", "web"], { allowFail: true })
}

function printDnsChecklist(prodEnv) {
  const host = publicHost(prodEnv)
  console.log("\n=== Live URL & DNS checklist ===")
  const listed = run(["domain", "list", "--service", "web", "--json"], {
    allowFail: true,
  })
  const text = `${listed.stdout || ""}`.trim()
  const railwayMatch = text.match(/[a-z0-9-]+\.up\.railway\.app/i)
  if (railwayMatch) {
    console.log(`Live URL (Railway): https://${railwayMatch[0]}`)
  }
  if (host) {
    console.log(`Custom URL: https://${host}`)
  }
  if (!host) {
    console.log("Set PUBLIC_BASE_URL in .env.prod, then run `pnpm dns` again.")
    console.log("Add a CNAME for that host and a TXT record at `_railway-verify`.")
    return
  }
  const status = run(["domain", "status", host, "--service", "web"], { allowFail: true })
  console.log(`--- ${host} ---`)
  console.log(
    (status.stdout || status.stderr || "No status yet. Attach the domain first.").trim(),
  )
  console.log("")
  console.log(`CNAME  ${host}  ->  the *.up.railway.app target Railway prints above`)
  console.log(
    `TXT    _railway-verify.${host}  ->  the railway-verify token Railway prints above`,
  )
}

function setReplicas(name, replicas) {
  const service = listServices().find((item) => item.name === name)
  if (!service) {
    console.log(`Skip missing service ${name}`)
    return
  }
  if (replicas > 0) {
    console.log(`${name} -> ${replicas} replica`)
    updateInstance(service.id, { numReplicas: replicas })
    const running = service.replicas?.running ?? 0
    if (service.deploymentStopped || !service.deploymentId || running === 0) {
      gql(
        `mutation($environmentId: String!, $serviceId: String!) {
          serviceInstanceDeploy(environmentId: $environmentId, serviceId: $serviceId)
        }`,
        { environmentId: environmentId(), serviceId: service.id },
      )
    }
    return
  }
  console.log(`${name} -> stopped`)
  run(["down", "--service", name, "--yes"], { allowFail: true })
}

function vendorFilevora() {
  const source = path.resolve(repoRoot, "../Filevora/packages/filevora")
  if (!fs.existsSync(path.join(source, "dist", "server", "index.js"))) {
    throw new Error(
      "Build Filevora before deploy: cd ../Filevora && pnpm install && pnpm --filter filevora build",
    )
  }
  fs.rmSync(vendorDir, { recursive: true, force: true })
  fs.mkdirSync(vendorDir, { recursive: true })
  for (const name of [
    "package.json",
    "README.md",
    "LICENSE",
    "capabilities.json",
    "bin",
    "dist",
  ]) {
    const from = path.join(source, name)
    if (!fs.existsSync(from)) continue
    fs.cpSync(from, path.join(vendorDir, name), { recursive: true })
  }
  console.log("Vendored Filevora into vendor/filevora")
}

function removeVendor() {
  fs.rmSync(path.join(repoRoot, "vendor"), { recursive: true, force: true })
}

function deployAll() {
  ensureDatabase("postgres", config.dataServices.postgres)
  ensureDatabase("redis", config.dataServices.redis)
  ensureBucket(config.buckets.assets)
  for (const service of config.compute) {
    ensureService(service.name)
    configureCompute(service)
    if (service.public) ensurePublicDomain(service)
  }
  const prodEnv = parseEnvFile(path.join(repoRoot, ".env.prod"))
  syncRuntimeEnv(prodEnv)
  vendorFilevora()
  try {
    for (const service of config.compute) {
      console.log(`Deploying ${service.name}`)
      run(["up", "--service", service.name, "--detach", "-y", "-c"])
    }
  } finally {
    removeVendor()
  }
  attachCustomDomain(prodEnv)
  printDnsChecklist(prodEnv)
  console.log(
    "\nDeploy started. `pnpm wake` restores compute. `pnpm hibernate` stops it.",
  )
}

function wake() {
  for (const service of config.compute) setReplicas(service.name, service.replicasWarm)
  console.log("Warm replica counts restored.")
}

function hibernate() {
  for (const service of config.compute) setReplicas(service.name, 0)
  console.log("Compute stopped. Postgres, Redis, and the bucket stay online.")
}

const command = process.argv[2] || "deploy"
const prodEnv = parseEnvFile(path.join(repoRoot, ".env.prod"))
if (command === "deploy") deployAll()
else if (command === "wake") wake()
else if (command === "hibernate") hibernate()
else if (command === "dns") printDnsChecklist(prodEnv)
else {
  console.error(`Unknown command ${command}`)
  process.exit(1)
}

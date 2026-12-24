#!/usr/bin/env node
/**
 * verify-sync-contract.mjs
 * Verifies Standard Webhooks HMAC-SHA256, local integration contract compliance,
 * and cross-repository parity between SangChill and SangQ.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')

let passed = 0
let failed = 0
let warned = 0

function pass(msg) {
  passed += 1
  console.log(`  [PASS] ${msg}`)
}

function fail(msg) {
  failed += 1
  console.error(`  [FAIL] ${msg}`)
}

function warn(msg) {
  warned += 1
  console.warn(`  [WARN] ${msg}`)
}

function assert(cond, msg) {
  if (cond) pass(msg)
  else fail(msg)
}

function readText(filePath) {
  return fs.readFileSync(filePath, 'utf8')
}

function signStandardWebhook(webhookId, timestampSec, rawBody, secret) {
  const signedContent = `${webhookId}.${timestampSec}.${rawBody}`
  const sigB64 = crypto.createHmac('sha256', secret).update(signedContent, 'utf8').digest('base64')
  return `v1,${sigB64}`
}

function verifyStandardWebhook({ webhookId, webhookTimestamp, webhookSignature, rawBody, secret, nowSec }) {
  if (!webhookId || !webhookTimestamp || !webhookSignature || !secret) return false
  const tsNum = Number(webhookTimestamp)
  if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > 300) return false
  const expected = signStandardWebhook(webhookId, webhookTimestamp, rawBody, secret)
  const expectedB64 = expected.slice(3)
  for (const entry of String(webhookSignature).split(/\s+/).filter(Boolean)) {
    const [ver, b64] = entry.split(',')
    if (ver !== 'v1' || !b64) continue
    const a = Buffer.from(b64, 'utf8')
    const b = Buffer.from(expectedB64, 'utf8')
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true
  }
  return false
}

function checkHmacSelfTest() {
  console.log('\n1. Standard Webhooks HMAC-SHA256 Self-Test')
  const secret = 'sq_test_secret_1234567890abcdef'
  const webhookId = 'evt_ORD-123456_order_confirmed'
  const nowSec = Math.floor(Date.now() / 1000)
  const rawBody = JSON.stringify({ specversion: '1.0', id: webhookId, type: 'order.confirmed' })
  const sig = signStandardWebhook(webhookId, String(nowSec), rawBody, secret)

  assert(sig.startsWith('v1,'), 'Signature uses v1,<base64> format')
  assert(
    verifyStandardWebhook({ webhookId, webhookTimestamp: String(nowSec), webhookSignature: sig, rawBody, secret, nowSec }),
    'Valid HMAC-SHA256 signature verifies within +-300s window'
  )
  assert(
    !verifyStandardWebhook({ webhookId, webhookTimestamp: String(nowSec), webhookSignature: sig, rawBody, secret: 'wrong_secret', nowSec }),
    'Mismatched secret is rejected'
  )
  assert(
    !verifyStandardWebhook({ webhookId, webhookTimestamp: String(nowSec - 301), webhookSignature: sig, rawBody, secret, nowSec }),
    'Expired timestamp (>300s) is rejected (anti-replay)'
  )
}

function checkContractDoc(root, label) {
  console.log(`\n2. Integration Contract Doc (${label})`)
  const docPath = path.join(root, 'docs', 'INTEGRATION_CONTRACT.md')
  if (!fs.existsSync(docPath)) {
    fail(`Missing ${docPath}`)
    return
  }
  pass('docs/INTEGRATION_CONTRACT.md exists')
  const doc = readText(docPath)
  const requiredTokens = [
    'CloudEvents v1.0',
    'webhook-id',
    'webhook-timestamp',
    'webhook-signature',
    'standard_webhook',
    'sangq_gas',
    'partnerWebhook',
    'completePairing',
    'syncOrderStatusFromSangChill',
    'verify:contract',
  ]
  for (const token of requiredTokens) {
    assert(doc.includes(token), `Contract doc references "${token}"`)
  }
}

function checkSangChillCode(root) {
  console.log('\n3. SangChill Functions Contract Check')
  const fnPath = path.join(root, 'functions', 'index.js')
  if (!fs.existsSync(fnPath)) {
    fail(`Missing ${fnPath}`)
    return null
  }
  const src = readText(fnPath)
  const symbols = [
    'buildCanonicalOrderEvent',
    'signStandardWebhook',
    'verifyStandardWebhookHmac',
    'PARTNER_STATUS_MAP',
    'exports.partnerWebhook',
    'exports.sangqOrderWebhook',
    'exports.createPairingToken',
    'exports.completePairing',
    'syncOrderStatusToSangQ',
    'integration_outbox',
    'integration_inbox',
    'shop_integrations',
  ]
  for (const sym of symbols) {
    assert(src.includes(sym), `functions/index.js contains ${sym}`)
  }

  const mapMatch = src.match(/const\s+PARTNER_STATUS_MAP\s*=\s*\{([\s\S]*?)\}/)
  assert(Boolean(mapMatch), 'PARTNER_STATUS_MAP object is defined')
  return { src, statusMapBody: mapMatch ? mapMatch[1] : '' }
}

function checkSangQCode(root) {
  console.log('\n4. SangQ Apps Script Contract Check')
  const gsPath = path.join(root, 'gas', 'Code.gs')
  if (!fs.existsSync(gsPath)) {
    fail(`Missing ${gsPath}`)
    return null
  }
  const src = readText(gsPath)
  const symbols = [
    'handleCloudEventOrderConfirmed',
    'sendSignedStandardWebhook',
    'dispatchPartnerWebhooks',
    'completeSangChillPairing',
    'syncOrderStatusFromSangChill',
    'getSangChillConfigPublic',
    'PRIVATE_SETTING_KEYS',
    'sangqOrderWebhook',
    'completePairing',
  ]
  for (const sym of symbols) {
    assert(src.includes(sym), `gas/Code.gs contains ${sym}`)
  }

  // Anti-loop check inside syncOrderStatusFromSangChill
  const syncFnMatch = src.match(/function\s+syncOrderStatusFromSangChill\s*\([^)]*\)\s*\{([\s\S]*?)\n\}/)
  if (syncFnMatch) {
    const bodyWithoutComments = syncFnMatch[1].replace(/\/\/.*$/gm, '')
    assert(
      !bodyWithoutComments.includes('notifySangChillWebhook(') &&
        !bodyWithoutComments.includes('dispatchPartnerWebhooks('),
      'syncOrderStatusFromSangChill does not trigger outbound webhooks (anti-loop)'
    )
  } else {
    fail('Could not parse syncOrderStatusFromSangChill function body')
  }

  // No duplicate top-level function declarations in Code.gs
  const fnNames = [...src.matchAll(/^function\s+([a-zA-Z0-9_]+)\s*\(/gm)].map((m) => m[1])
  const seenFns = new Set()
  const dupFns = new Set()
  for (const fn of fnNames) {
    if (seenFns.has(fn)) dupFns.add(fn)
    seenFns.add(fn)
  }
  assert(
    dupFns.size === 0,
    dupFns.size === 0
      ? 'gas/Code.gs has no duplicate function declarations'
      : `gas/Code.gs has duplicate functions: ${[...dupFns].join(', ')}`
  )

  // Concurrency lock in createOrder
  assert(
    src.includes('LockService.getScriptLock()'),
    'gas/Code.gs uses LockService.getScriptLock() to prevent duplicate queue numbers'
  )

  // Phase 2: HMAC Reverse Sync & Partner Retry Queue
  assert(
    src.includes('webhook_signature') && src.includes('processPartnerWebhookRetries'),
    'gas/Code.gs supports HMAC reverse sync & partner webhook retry queue'
  )

  return { src }
}

function checkCrossRepoParity(sangChill, sangQ) {
  console.log('\n5. Cross-Repo Parity (SangChill <-> SangQ)')
  if (!sangChill || !sangQ) {
    warn('Sibling repo not found; skipping cross-repo parity checks')
    return
  }

  for (const st of ['cooking', 'ready', 'completed', 'cancelled']) {
    assert(
      new RegExp(`\\b${st}\\s*:`).test(sangChill.statusMapBody),
      `SangChill PARTNER_STATUS_MAP handles SangQ outbound status "${st}"`
    )
  }

  assert(
    sangChill.src.includes("action: 'syncOrderStatusFromSangChill'") &&
      sangQ.src.includes("case 'syncOrderStatusFromSangChill':"),
    'Reverse sync action "syncOrderStatusFromSangChill" matches on both sides'
  )

  assert(
    sangChill.src.includes('exports.completePairing') &&
      sangQ.src.includes('cloudfunctions.net/completePairing'),
    'One-Click Pairing endpoint "completePairing" matches on both sides'
  )

  assert(
    sangChill.src.includes("specversion: '1.0'") &&
      sangChill.src.includes('unitPrice:') &&
      sangQ.src.includes("String(body.specversion) === '1.0'") &&
      sangQ.src.includes('it.unitPrice'),
    'CloudEvents v1.0 schema & item fields (specversion, unitPrice) match on both sides'
  )

  assert(
    sangChill.src.includes('`${webhookId}.${timestampSec}.${rawBody}`') &&
      sangQ.src.includes("webhookId + '.' + webhookTimestamp + '.' + payloadStr"),
    'Standard Webhooks HMAC signing string format matches on both sides'
  )
}

function main() {
  console.log(`Running verify-sync-contract from: ${repoRoot}`)
  checkHmacSelfTest()

  const isSangChill = fs.existsSync(path.join(repoRoot, 'functions', 'index.js'))
  const isSangQ = fs.existsSync(path.join(repoRoot, 'gas', 'Code.gs'))

  const sangChillRoot = isSangChill ? repoRoot : path.resolve(repoRoot, '..', 'SangChill')
  const sangQRoot = isSangQ ? repoRoot : path.resolve(repoRoot, '..', 'SangQ')

  checkContractDoc(repoRoot, isSangChill ? 'SangChill' : isSangQ ? 'SangQ' : 'Local')

  const sangChillInfo = fs.existsSync(sangChillRoot) ? checkSangChillCode(sangChillRoot) : null
  const sangQInfo = fs.existsSync(sangQRoot) ? checkSangQCode(sangQRoot) : null

  checkCrossRepoParity(sangChillInfo, sangQInfo)

  console.log(`\nSummary: ${passed} passed, ${failed} failed, ${warned} warnings`)
  if (failed > 0) process.exit(1)
}

main()

#!/usr/bin/env node
/**
 * verify-gas-live.mjs
 * Post-deploy smoke check for SangQ Google Apps Script Web App.
 * Verifies the live Web App URL returns HTTP 200 and valid JSON { ok: true, data: { menus: [...] } }
 * so 403 Forbidden / un-authorized deployment issues are caught immediately.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')

const DEFAULT_GAS_URL =
  'https://script.google.com/macros/s/AKfycbzkSt-g2nFLdhgGEvTEWSrChkJ4nlhjiJJr-_576J0kCKIdi8miYf-6i5RQBaeUR-0yWQ/exec'

function readEnvUrl() {
  if (process.env.SANGQ_GAS_URL) return process.env.SANGQ_GAS_URL.trim()
  const argUrl = process.argv.find((a) => a.startsWith('--url='))
  if (argUrl) return argUrl.slice('--url='.length).trim()

  for (const envFile of ['.env.local', '.env']) {
    const p = path.join(repoRoot, envFile)
    if (!fs.existsSync(p)) continue
    const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/)
    for (const line of lines) {
      const m = line.match(/^\s*VITE_APPS_SCRIPT_URL\s*=\s*(.+)\s*$/)
      if (m && m[1]) {
        return m[1].replace(/^["']|["']$/g, '').trim()
      }
    }
  }
  return DEFAULT_GAS_URL
}

async function main() {
  const baseUrl = readEnvUrl()
  if (!baseUrl.startsWith('https://script.google.com/macros/s/')) {
    console.error(`[FAIL] Invalid GAS Web App URL: ${baseUrl}`)
    process.exit(1)
  }

  const testUrl = `${baseUrl}${baseUrl.includes('?') ? '&' : '?'}action=getMenu`
  console.log(`Checking live SangQ GAS Web App: ${testUrl}`)

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)

  try {
    const res = await fetch(testUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
    })

    if (res.status === 401 || res.status === 403) {
      console.error(`[FAIL] HTTP ${res.status} (${res.statusText})`)
      console.error(
        '  -> กรุณาเปิด GAS Editor > Deploy > Manage deployments > Edit > ตั้งค่า Who has access เป็น "Anyone" และกด Authorize access ให้เรียบร้อย'
      )
      process.exit(1)
    }

    if (!res.ok) {
      console.error(`[FAIL] HTTP ${res.status} (${res.statusText})`)
      process.exit(1)
    }

    const json = await res.json()
    if (!json || json.ok !== true || !Array.isArray(json.data?.menus)) {
      console.error('[FAIL] Response JSON does not match { ok: true, data: { menus: [...] } }')
      process.exit(1)
    }

    console.log(`[PASS] GAS Web App live check OK (HTTP ${res.status}, ${json.data.menus.length} menus)`)
  } catch (err) {
    console.error(`[FAIL] Request failed: ${err?.message || err}`)
    process.exit(1)
  } finally {
    clearTimeout(timer)
  }
}

main()

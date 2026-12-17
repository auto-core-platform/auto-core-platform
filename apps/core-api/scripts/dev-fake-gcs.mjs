#!/usr/bin/env node
/**
 * Minimal local stand-in for Google Cloud Storage, for local demos only (never production).
 *
 * Start it, then run core-api with STORAGE_EMULATOR_HOST=http://localhost:4443 and any bucket name in
 * WORKSHOP_MEDIA_BUCKET. @google-cloud/storage then talks to this server without credentials. Objects are kept
 * as files under DEV_FAKE_GCS_DIR (default .demo-gcs next to this package).
 *
 * Supports what core-api uses: multipart and simple uploads, metadata, download, delete, and the direct
 * GET /<bucket>/<key> links core-api hands out instead of signed URLs while the emulator is set.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PORT = Number(process.env.DEV_FAKE_GCS_PORT ?? 4443)
const ROOT = path.resolve(
  process.env.DEV_FAKE_GCS_DIR ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.demo-gcs'),
)

const CRC32C_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0x82f63b78 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32cBase64(bytes) {
  let crc = 0xffffffff
  for (const byte of bytes) crc = CRC32C_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  const out = Buffer.alloc(4)
  out.writeUInt32BE((crc ^ 0xffffffff) >>> 0)
  return out.toString('base64')
}

const objectPath = (bucket, name) => path.join(ROOT, bucket, ...name.split('/'))

function writeObject(bucket, name, bytes, contentType) {
  const file = objectPath(bucket, name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, bytes)
  fs.writeFileSync(`${file}.meta.json`, JSON.stringify({ contentType: contentType || 'application/octet-stream' }))
  return metadata(bucket, name)
}

function metadata(bucket, name) {
  const file = objectPath(bucket, name)
  if (!fs.existsSync(file)) return null
  const bytes = fs.readFileSync(file)
  const meta = fs.existsSync(`${file}.meta.json`) ? JSON.parse(fs.readFileSync(`${file}.meta.json`, 'utf8')) : {}
  const stat = fs.statSync(file)
  return {
    kind: 'storage#object',
    id: `${bucket}/${name}/1`,
    name,
    bucket,
    generation: String(Math.floor(stat.mtimeMs)),
    metageneration: '1',
    contentType: meta.contentType ?? 'application/octet-stream',
    size: String(bytes.length),
    md5Hash: crypto.createHash('md5').update(bytes).digest('base64'),
    crc32c: crc32cBase64(bytes),
    timeCreated: stat.birthtime.toISOString(),
    updated: stat.mtime.toISOString(),
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

/** Splits a multipart body into parts with headers and raw bytes. */
function parseMultipart(body, contentType) {
  const boundary = /boundary="?([^";]+)"?/i.exec(contentType ?? '')?.[1]
  if (!boundary) return []
  const delimiter = Buffer.from(`--${boundary}`)
  const parts = []
  let start = body.indexOf(delimiter)
  while (start !== -1) {
    const next = body.indexOf(delimiter, start + delimiter.length)
    if (next === -1) break
    const chunk = body.subarray(start + delimiter.length, next)
    const headerEnd = chunk.indexOf('\r\n\r\n')
    if (headerEnd !== -1) {
      const headers = chunk.subarray(0, headerEnd).toString('utf8')
      let data = chunk.subarray(headerEnd + 4)
      if (data.subarray(-2).toString() === '\r\n') data = data.subarray(0, -2)
      parts.push({ headers, data })
    }
    start = next
  }
  return parts
}

function send(res, status, body, headers = {}) {
  const isJson = body !== null && typeof body === 'object' && !Buffer.isBuffer(body)
  res.writeHead(status, {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'access-control-allow-headers': '*',
    ...(isJson ? { 'content-type': 'application/json' } : {}),
    ...headers,
  })
  res.end(isJson ? JSON.stringify(body) : body)
}

const notFound = (res) => send(res, 404, { error: { code: 404, message: 'No such object.' } })

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://localhost:${PORT}`)
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    if (req.method === 'OPTIONS') return send(res, 204, '')

    // Uploads: /upload/storage/v1/b/<bucket>/o?uploadType=multipart|media&name=...
    if (req.method === 'POST' && parts[0] === 'upload' && parts[3] === 'b' && parts[5] === 'o') {
      const bucket = parts[4]
      const body = await readBody(req)
      if (url.searchParams.get('uploadType') === 'multipart') {
        const [metaPart, dataPart] = parseMultipart(body, req.headers['content-type'])
        const meta = JSON.parse(metaPart?.data.toString('utf8') || '{}')
        const name = meta.name ?? url.searchParams.get('name')
        const type = /content-type:\s*([^\r\n]+)/i.exec(dataPart?.headers ?? '')?.[1] ?? meta.contentType
        return send(res, 200, writeObject(bucket, name, dataPart?.data ?? Buffer.alloc(0), meta.contentType ?? type))
      }
      const name = url.searchParams.get('name')
      return send(res, 200, writeObject(bucket, name, body, req.headers['content-type']))
    }

    // JSON API: /storage/v1/b/<bucket>/o/<name>; with the emulator the client drops the /storage/v1 prefix.
    const api = parts[0] === 'storage' && parts[1] === 'v1' ? parts.slice(2) : parts
    if (api[0] === 'b' && api[2] === 'o' && api.length >= 4) {
      const bucket = api[1]
      const name = api.slice(3).join('/')
      if (req.method === 'DELETE') {
        const file = objectPath(bucket, name)
        if (!fs.existsSync(file)) return notFound(res)
        fs.rmSync(file)
        fs.rmSync(`${file}.meta.json`, { force: true })
        return send(res, 204, '')
      }
      const meta = metadata(bucket, name)
      if (!meta) return notFound(res)
      if (url.searchParams.get('alt') === 'media') {
        return send(res, 200, fs.readFileSync(objectPath(bucket, name)), { 'content-type': meta.contentType })
      }
      return send(res, 200, meta)
    }

    // Downloads: /download/storage/v1/b/<bucket>/o/<name>?alt=media
    if (parts[0] === 'download' && parts[3] === 'b' && parts[5] === 'o') {
      const bucket = parts[4]
      const name = parts.slice(6).join('/')
      const meta = metadata(bucket, name)
      if (!meta) return notFound(res)
      return send(res, 200, fs.readFileSync(objectPath(bucket, name)), { 'content-type': meta.contentType })
    }

    // Direct object links: /<bucket>/<name>
    if (req.method === 'GET' && parts.length >= 2) {
      const bucket = parts[0]
      const name = parts.slice(1).join('/')
      const meta = metadata(bucket, name)
      if (!meta) return notFound(res)
      return send(res, 200, fs.readFileSync(objectPath(bucket, name)), {
        'content-type': meta.contentType,
        'cache-control': 'private, max-age=0',
      })
    }

    return send(res, 404, { error: { code: 404, message: `Not supported: ${req.method} ${url.pathname}` } })
  } catch (error) {
    return send(res, 500, { error: { code: 500, message: String(error) } })
  }
})

server.listen(PORT, () => {
  console.log(`dev-fake-gcs listening on http://localhost:${PORT}, storing objects in ${ROOT}`)
})

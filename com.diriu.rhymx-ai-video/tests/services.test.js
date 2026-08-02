const assert = require('assert')
const fs = require('fs')
const http = require('http')
const os = require('os')
const path = require('path')
require('../js/core.js')
const Services = require('../js/node-services.js')
const servicesSource = fs.readFileSync(path.join(__dirname, '..', 'js', 'node-services.js'), 'utf8')

assert.match(servicesSource, /videoDuration:\s*"long"/, 'YouTube search must use the original app long-form filter to exclude Shorts')
assert.ok(servicesSource.includes('getYouTubePreviewUrl'), 'YouTube preview must resolve a native video stream instead of relying on a CEP iframe')
assert.ok(servicesSource.includes('Wikimedia Commons fallback'), 'DuckDuckGo HTTP blocking needs a transparent image-search fallback')
assert.ok(servicesSource.includes('"Sec-Fetch-Site": "same-origin"'), 'DuckDuckGo requests need current browser-compatible headers')

function wavBuffer(seconds, sampleRate = 8000) {
  const samples = Math.floor(seconds * sampleRate)
  const dataSize = samples * 2
  const buffer = Buffer.alloc(44 + dataSize)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataSize, 40)
  return buffer
}

async function run() {
  const extensionRoot = path.join(__dirname, '..')
  Services.configure(extensionRoot)
  const temporary = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'rhymx-service-test-'))
  try {
    const audioPath = path.join(temporary, 'one-second.wav')
    await fs.promises.writeFile(audioPath, wavBuffer(1))
    const duration = await Services.mediaDuration(audioPath)
    assert.ok(duration > 0.95 && duration < 1.05, `expected a one-second WAV, got ${duration}`)
    assert.equal(await Services.fileExists(audioPath), true)
    assert.equal(await Services.fileExists(path.join(temporary, 'missing.wav')), false)

    const projectPath = path.join(temporary, 'My Project.prproj')
    await fs.promises.writeFile(projectPath, 'test project placeholder')
    const youtubeDirectory = Services.projectMediaDirectory(projectPath, 'Youtube')
    assert.equal(youtubeDirectory, path.join(temporary, 'Media', 'Youtube'))

    let downloadAttempts = 0
    const retryServer = http.createServer((_request, response) => {
      downloadAttempts += 1
      if (downloadAttempts < 3) {
        response.writeHead(429, { 'Content-Type': 'text/plain', 'Retry-After': '0' })
        response.end('rate limited')
        return
      }
      response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': '8' })
      response.end(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    })
    await new Promise((resolve, reject) => {
      retryServer.once('error', reject)
      retryServer.listen(0, '127.0.0.1', resolve)
    })
    try {
      const address = retryServer.address()
      const downloadedImage = await Services.downloadMedia({
        id: 'rate-limited-image', title: 'Rate limited image', provider: 'DuckDuckGo', kind: 'image',
        providerUrl: `http://127.0.0.1:${address.port}/source`,
        downloadUrl: `http://127.0.0.1:${address.port}/image`,
      }, projectPath)
      assert.equal(downloadAttempts, 3, 'media downloads should retry HTTP 429 twice before failing')
      assert.equal(path.extname(downloadedImage), '.png')
      assert.equal((await fs.promises.readFile(downloadedImage)).length, 8)
    } finally {
      await new Promise((resolve) => retryServer.close(resolve))
    }

    const srtPath = await Services.writeSrt([
      { id: 'scene-1', startTimeSec: 0, endTimeSec: 1, transcriptText: 'Hello Premiere', keywords: [] },
    ], projectPath, 'Sequence One')
    assert.equal(path.dirname(srtPath), path.join(temporary, 'Media', 'Transcripts'))
    assert.ok((await fs.promises.readFile(srtPath, 'utf8')).includes('Hello Premiere'))

    const scenes = Array.from({ length: 57 }, (_, index) => ({
      id: `scene-${index + 1}`,
      startTimeSec: index,
      endTimeSec: index + 1,
      durationSec: 1,
      transcriptText: `Scene ${index + 1}`,
      keywords: [`unique query ${index + 1}`],
      media: index < 40 ? { id: `pexels_video_${index + 1}`, sourceId: String(index + 1), provider: 'Pexels Videos' } : null,
    }))
    let pexelsSearches = 0
    const matchResult = await Services.autoMatchPexels(scenes, 'test-key', null, async (query) => {
      pexelsSearches += 1
      const id = 1000 + pexelsSearches
      return [{
        id,
        duration: 8,
        width: 1920,
        height: 1080,
        image: `https://example.test/${id}.jpg`,
        url: `https://pexels.test/${id}`,
        user: { name: 'Tester' },
        video_files: [{ file_type: 'video/mp4', width: 1920, height: 1080, link: `https://example.test/${id}.mp4` }],
      }]
    })
    assert.equal(matchResult.stats.matched, 57)
    assert.equal(pexelsSearches, 17, 'matching should resume after the existing 40 instead of stopping there or rematching them')
    process.stdout.write('✓ bundled FFprobe and project-local media services work\n')
  } finally {
    await fs.promises.rm(temporary, { recursive: true, force: true })
  }
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

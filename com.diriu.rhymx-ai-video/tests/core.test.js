const assert = require('assert')
const Core = require('../js/core.js')

function test(name, run) {
  try {
    run()
    process.stdout.write(`✓ ${name}\n`)
  } catch (error) {
    process.stderr.write(`✗ ${name}\n`)
    throw error
  }
}

test('groups timed words into ordered scenes', () => {
  const scenes = Core.groupWordsIntoScenes([
    { word: 'A', start: 0, end: 0.4 },
    { word: 'first', start: 0.4, end: 0.9 },
    { word: 'sentence.', start: 0.9, end: 2.7 },
    { word: 'Next', start: 3.1, end: 3.5 },
    { word: 'scene', start: 3.5, end: 4.2 },
  ])
  assert.equal(scenes.length, 2)
  assert.equal(scenes[0].transcriptText, 'A first sentence.')
  assert.equal(scenes[1].startTimeSec, 3.1)
})

test('builds Premiere-compatible SRT timing', () => {
  const srt = Core.buildSrt([
    { id: 'one', startTimeSec: 1.25, endTimeSec: 3.5, transcriptText: 'Hello world', keywords: [] },
  ])
  assert.ok(srt.includes('00:00:01,250 --> 00:00:03,500'))
  assert.ok(srt.includes('Hello world'))
})

test('fills voice pauses by extending the scene in front', () => {
  const scenes = Core.fillSceneGaps([
    { id: 'one', startTimeSec: 0.2, endTimeSec: 2, transcriptText: 'First', keywords: [] },
    { id: 'two', startTimeSec: 3.5, endTimeSec: 5, transcriptText: 'Second', keywords: [] },
  ], 6)
  assert.equal(scenes[0].startTimeSec, 0)
  assert.equal(scenes[0].endTimeSec, 3.5)
  assert.equal(scenes[0].durationSec, 3.5)
  assert.equal(scenes[1].endTimeSec, 6)
})

test('chooses the largest Pexels MP4 up to 1080p', () => {
  const selected = Core.bestPexelsFile({ video_files: [
    { file_type: 'video/mp4', width: 640, height: 360, link: 'small' },
    { file_type: 'video/mp4', width: 1920, height: 1080, link: 'hd' },
    { file_type: 'video/mp4', width: 3840, height: 2160, link: '4k' },
  ] })
  assert.equal(selected.link, 'hd')
})

test('deduplicates words from overlapping Groq chunks', () => {
  const words = Core.mergeChunkWords([
    [{ text: 'overlap', start: 10, end: 10.4 }],
    [{ text: 'overlap', start: 10.1, end: 10.5 }, { text: 'continues', start: 10.5, end: 11 }],
  ])
  assert.deepEqual(words.map((word) => word.text), ['overlap', 'continues'])
})

test('sanitizes render filenames', () => {
  assert.equal(Core.sanitizeFilename('Scene: One?*'), 'Scene_ One__')
})

process.stdout.write('All Rhymx core tests passed.\n')

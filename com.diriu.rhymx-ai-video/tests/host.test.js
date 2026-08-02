const assert = require('assert')
const fs = require('fs')
const path = require('path')
const vm = require('vm')

const source = fs.readFileSync(path.join(__dirname, '..', 'jsx', 'host.jsx'), 'utf8')
function ExtendScriptFile(filePath) {
  this.fsName = filePath
  this.parent = { fsName: path.win32.dirname(filePath) }
}
function ExtendScriptTime() {
  this.seconds = 0
}
const context = {
  $: {},
  JSON,
  decodeURIComponent,
  Math,
  String,
  Number,
  Error,
  ProjectItemType: { BIN: 2 },
  File: ExtendScriptFile,
  Time: ExtendScriptTime,
  app: {
    project: {
      name: 'Test Project',
      path: 'C:\\Projects\\test.prproj',
      activeSequence: null,
      sequences: { numSequences: 0 },
    },
  },
}

vm.createContext(context)
new vm.Script(source, { filename: 'host.jsx' }).runInContext(context)

assert.ok(context.$._rhymx, 'host bridge should register $._rhymx')
assert.equal(context.$._rhymx.ping(), 'RHYMX_HOST_OK|1.4.3')
const result = JSON.parse(context.$._rhymx.dispatch('getContext', ''))
assert.equal(result.ok, true)
assert.equal(result.data.projectName, 'Test Project')
assert.equal(result.data.projectPath, 'C:\\Projects\\test.prproj')
assert.equal(result.data.projectDirectory, 'C:\\Projects')
assert.deepEqual(result.data.sequences, [])

const sanitizedBin = JSON.parse(context.$._rhymx.dispatch('importMedia', encodeURIComponent(JSON.stringify({ paths: [], category: '  You/Tube:*?"<>|  ' }))))
assert.equal(sanitizedBin.ok, true)
assert.equal(sanitizedBin.data.bin, 'Media/You_Tube_______')

function collection(items) {
  const output = { numItems: items.length }
  items.forEach((item, index) => { output[index] = item })
  return output
}

let subclipCalls = 0
const pexelsBin = { type: 2, name: 'Pexels Videos', nodeId: 'bin-pexels', children: collection([]) }
const voiceoverBin = { type: 2, name: 'Voiceover', nodeId: 'bin-voiceover', children: collection([]) }
const mediaBin = {
  type: 2,
  name: 'Media',
  nodeId: 'bin-media',
  children: collection([pexelsBin, voiceoverBin]),
  createBin() { throw new Error('test should reuse an existing child bin') },
}
const videoItem = {
  name: 'Pexels clip.mp4',
  nodeId: 'video-1',
  parent: pexelsBin,
  sourceIn: 0,
  sourceOut: 30,
  getInPoint() { return { seconds: this.sourceIn } },
  getOutPoint() { return { seconds: this.sourceOut } },
  setInPoint(value, mediaType) { assert.equal(mediaType, 1); this.sourceIn = Number(value); return null },
  setOutPoint(value, mediaType) { assert.equal(mediaType, 1); this.sourceOut = Number(value); return null },
  createSubClip() { subclipCalls += 1; throw new Error('scene placement must not create Project-panel subclips') },
}
const audioItem = { name: 'voiceover.mp3', nodeId: 'audio-1', parent: voiceoverBin }
const rootItem = {
  children: collection([mediaBin]),
  findItemsMatchingMediaPath(mediaPath) {
    if (mediaPath === 'E:\\Media\\Pexels clip.mp4') return [videoItem]
    if (mediaPath === 'E:\\Audio\\voiceover.mp3') return [audioItem]
    return []
  },
  createBin() { throw new Error('test should reuse Media bin') },
}
const followingClip = { start: { seconds: 6 }, end: { seconds: 10 }, projectItem: { nodeId: 'following-clip' } }
const videoClips = collection([followingClip])
const audioClips = collection([])
let videoOverwriteTime = null
let audioOverwriteTime = null
const videoTrack = {
  clips: videoClips,
  overwriteClip(projectItem, seconds) {
    assert.equal(projectItem, videoItem)
    videoOverwriteTime = seconds
    assert.equal(projectItem.sourceOut - projectItem.sourceIn, 4.5, 'source must be trimmed before overwrite so later clips survive')
    this.clips[0] = { start: { seconds: Number(seconds) }, end: { seconds: Number(seconds) + 4.5 }, projectItem }
    this.clips[1] = followingClip
    this.clips.numItems = 2
    return true
  },
}
const audioTrack = {
  clips: audioClips,
  overwriteClip(projectItem, seconds) {
    assert.equal(projectItem, audioItem)
    audioOverwriteTime = seconds
    this.clips[0] = { start: { seconds: Number(seconds) }, end: { seconds: 180 }, projectItem }
    this.clips.numItems = 1
    return true
  },
}
context.app.project.rootItem = rootItem
context.app.project.activeSequence = {
  sequenceID: 'sequence-1',
  name: 'Sequence 01',
  end: '2540160000000',
  frameSizeHorizontal: 1920,
  frameSizeVertical: 1080,
  videoTracks: { numTracks: 1, 0: videoTrack },
  audioTracks: { numTracks: 1, 0: audioTrack },
}

const placeResult = JSON.parse(context.$._rhymx.dispatch('placeSceneMedia', encodeURIComponent(JSON.stringify({
  trackIndex: 0,
  items: [{ path: 'E:\\Media\\Pexels clip.mp4', category: 'Pexels Videos', kind: 'video', startTimeSec: 1.25, durationSec: 4.5 }],
}))))
assert.equal(placeResult.ok, true)
assert.equal(placeResult.data.placed, 1)
assert.equal(placeResult.data.track, 'V1')
assert.equal(videoOverwriteTime, 1.25, 'video-track overwrite should receive seconds, not a Time object')
assert.equal(videoClips[0].end.seconds, 5.75)
assert.equal(videoClips[1], followingClip, 'single-scene replacement must not clear following timeline segments')
assert.equal(videoItem.sourceIn, 0, 'Project item in point must be restored after placement')
assert.equal(videoItem.sourceOut, 30, 'Project item out point must be restored after placement')
assert.equal(subclipCalls, 0, 'scene placement should not create redundant Project-panel subclips')

videoTrack.clips = collection([])
videoTrack.overwriteClip = function silentOverwriteFailure() { return true }
const silentFailure = JSON.parse(context.$._rhymx.dispatch('placeSceneMedia', encodeURIComponent(JSON.stringify({
  trackIndex: 0,
  items: [{ path: 'E:\\Media\\Pexels clip.mp4', category: 'Pexels Videos', startTimeSec: 9, durationSec: 2 }],
}))))
assert.equal(silentFailure.ok, false)
assert.ok(silentFailure.error.includes('did not create a timeline clip'))

const voiceoverResult = JSON.parse(context.$._rhymx.dispatch('placeVoiceover', encodeURIComponent(JSON.stringify({
  path: 'E:\\Audio\\voiceover.mp3', trackIndex: 0, startTimeSec: 0,
}))))
assert.equal(voiceoverResult.ok, true)
assert.equal(voiceoverResult.data.track, 'A1')
assert.equal(audioOverwriteTime, 0)

process.stdout.write('✓ ExtendScript host bridge compiles and dispatches\n')

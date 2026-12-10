const fs = require('node:fs')
const path = require('node:path')
const file = path.join(__dirname, 'node_modules/react-native-track-player/android/src/main/java/com/guichaguri/trackplayer/service/metadata/MetadataManager.java')
const original = fs.readFileSync(file, 'utf8')
let source = original
const previous = /addAction\(previousAction,\s*PlaybackStateCompat\.ACTION_SKIP_TO_PREVIOUS,\s*compact\);/
const rewind = /addAction\(rewindAction,\s*PlaybackStateCompat\.ACTION_REWIND,\s*compact\);/
const p = source.match(previous), r = source.match(rewind)
if (!p || !r) throw new Error('Pinned TrackPlayer notification actions changed; review the patch before building.')
if (p.index < r.index) {
  const placeholder = '__FLOW_PREVIOUS_NOTIFICATION_ACTION__'
  source = source.replace(p[0], placeholder).replace(r[0], p[0]).replace(placeholder, r[0])
}
if (!source.includes('setShowWhen(false)')) {
  const constructor = 'builder = new NotificationCompat.Builder(service, channel);'
  if (!source.includes(constructor)) throw new Error('Pinned TrackPlayer notification constructor changed.')
  source = source.replace(constructor, 'builder = new NotificationCompat.Builder(service, channel).setShowWhen(false);')
}
if (source !== original) fs.writeFileSync(file, source, 'utf8')

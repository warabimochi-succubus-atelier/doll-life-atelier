// ブラウザ用のスクリプト（js/ のファイル）を、Node の vm で読み込む。
// 1つのスクリプトの const は、後から読むスクリプトからも見える（index.html で順に読むのと同じ）
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const FILES = ['js/app-info.js', 'js/version.js', 'js/exif.js', 'js/sun.js', 'js/camera.js', 'js/scale.js', 'js/life.js', 'js/match.js', 'js/doll.js', 'js/lines.js', 'js/shot.js', 'js/story.js', 'js/weather.js', 'js/guide.js', 'js/overlay.js', 'js/marker.js', 'js/take.js', 'js/compose.js', 'js/crop.js', 'js/mask.js', 'js/area.js', 'js/stand.js', 'js/front.js', 'js/plate.js', 'js/tint.js', 'js/texture.js', 'js/fall.js', 'js/look.js', 'js/deco.js', 'js/finish.js', 'js/pane.js', 'js/depth.js', 'js/cutout.js', 'js/key.js', 'js/pairing.js', 'js/backup.js', 'js/qr.js', 'js/qr-read.js', 'js/pc-link.js', 'js/motion.js', 'js/camera-move.js', 'js/mp4.js', 'js/parallax.js', 'js/video-fx.js', 'js/video.js', 'js/choose.js', 'js/batch.js', 'js/cut-jobs.js', 'js/update.js', 'js/history.js'];

function load() {
  const ctx = vm.createContext({ console }); // document や window は渡さない（計算が画面に依存していないことも確かめる）
  for (const f of FILES) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  const get = (name) => vm.runInContext(name, ctx);
  return { APP_INFO: get('APP_INFO'), APP_VERSION: get('APP_VERSION'), Exif: get('Exif'), Sun: get('Sun'), Camera: get('Camera'), Scale: get('Scale'), Life: get('Life'), Match: get('Match'), Doll: get('Doll'), Lines: get('Lines'), Shot: get('Shot'), Story: get('Story'), Weather: get('Weather'), Guide: get('Guide'), Overlay: get('Overlay'), Marker: get('Marker'), Take: get('Take'), Compose: get('Compose'), Crop: get('Crop'), Mask: get('Mask'), Area: get('Area'), Stand: get('Stand'), Front: get('Front'), Plate: get('Plate'), Tint: get('Tint'), Texture: get('Texture'), Fall: get('Fall'), Look: get('Look'), Deco: get('Deco'), Finish: get('Finish'), Pane: get('Pane'), Depth: get('Depth'), Cutout: get('Cutout'), Key: get('Key'), Pairing: get('Pairing'), Backup: get('Backup'), Qr: get('Qr'), QrRead: get('QrRead'), PcLink: get('PcLink'), Motion: get('Motion'), CameraMove: get('CameraMove'), Mp4: get('Mp4'), Parallax: get('Parallax'), VideoFx: get('VideoFx'), Video: get('Video'), Choose: get('Choose'), Batch: get('Batch'), CutJobs: get('CutJobs'), Update: get('Update'), History: get('History') };
}

// vm の中で作った配列・オブジェクトは別の realm のものなので、比べる前に JSON で通常の値にする
const plain = (v) => JSON.parse(JSON.stringify(v));

const near = (actual, expected, tolerance, label = '') => {
  if (!(Math.abs(actual - expected) <= tolerance)) throw new Error(`${label} ${actual} は ${expected} ± ${tolerance} の範囲にない`);
};

module.exports = { load, plain, near };

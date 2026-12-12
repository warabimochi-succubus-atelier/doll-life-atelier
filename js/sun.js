// 太陽の位置（NOAA の太陽位置アルゴリズム）。外部の API は使わず、端末の中で計算する
const Sun = (() => {
  const RAD = Math.PI / 180;
  const sin = (d) => Math.sin(d * RAD), cos = (d) => Math.cos(d * RAD);

  // 時刻（UTC のミリ秒）から、太陽の赤緯（度）と均時差（分）
  function solar(time) {
    const T = (time / 86400000 + 2440587.5 - 2451545) / 36525;
    const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
    const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
    const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
    const C = sin(M) * (1.914602 - T * (0.004817 + 0.000014 * T)) + sin(2 * M) * (0.019993 - 0.000101 * T) + sin(3 * M) * 0.000289;
    const node = 125.04 - 1934.136 * T;
    const lambda = L0 + C - 0.00569 - 0.00478 * sin(node);
    const eps = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60 + 0.00256 * cos(node);
    const y = Math.tan((eps * RAD) / 2) ** 2;
    return {
      declination: Math.asin(sin(eps) * sin(lambda)) / RAD,
      equationOfTime: (4 / RAD) * (y * sin(2 * L0) - 2 * e * sin(M) + 4 * e * y * sin(M) * cos(2 * L0) - 0.5 * y * y * sin(4 * L0) - 1.25 * e * e * sin(2 * M)),
    };
  }

  // 太陽の高度と方位（度）。方位は北 = 0°、東 = 90°。高度は大気による浮き上がり（地平線近くで約0.5°）を含めない
  function position(time, lat, lon) {
    const { declination, equationOfTime } = solar(time);
    const minutes = (((time / 60000) % 1440) + 1440) % 1440;
    const hourAngle = (minutes + equationOfTime + 4 * lon) / 4 - 180;
    const s = sin(lat) * sin(declination) + cos(lat) * cos(declination) * cos(hourAngle);
    const azimuth = Math.atan2(-cos(declination) * sin(hourAngle), cos(lat) * sin(declination) - sin(lat) * cos(declination) * cos(hourAngle)) / RAD;
    return { elevation: Math.asin(Math.max(-1, Math.min(1, s))) / RAD, azimuth: (azimuth + 360) % 360 };
  }

  // カメラから見た太陽の向き：正面 = 0°、右 = プラス、左 = マイナス（−180°〜180°）
  const relative = (azimuth, heading) => ((((azimuth - heading + 180) % 360) + 360) % 360) - 180;

  // 向きの言い方（「左前方」など）
  function describe(rel) {
    const a = Math.abs(rel);
    if (a < 15) return '正面（逆光）';
    if (a > 165) return '真後ろ（順光）';
    return (rel > 0 ? '右' : '左') + (a < 75 ? '前方' : a <= 105 ? '横' : '後ろ');
  }

  return { solar, position, relative, describe };
})();

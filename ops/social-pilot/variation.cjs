const { randomInt } = require('node:crypto');
const path = require('node:path');
const tracks = require('./tracks.json');
const original = '331music_rock_short-02.mp3';

function musicPath(file) {
  if (file === original) return process.env.PILOT_MUSIC || '/input/music.mp3';
  return path.join(process.env.PILOT_MUSIC_DIR || '/input/musik', file);
}

function reserveVariation(db, day) {
  db.exec('CREATE TABLE IF NOT EXISTS reel_variations (day TEXT PRIMARY KEY, track TEXT NOT NULL, theme TEXT NOT NULL)');
  db.exec('BEGIN IMMEDIATE');
  try {
    let choice = db.prepare('SELECT track, theme FROM reel_variations WHERE day=?').get(day);
    if (!choice) {
      const history = db.prepare('SELECT track FROM reel_variations ORDER BY rowid').all();
      const plays = new Map(tracks.map(track => [track.file, 0]));
      for (const {track} of history) {
        if (plays.has(track)) plays.set(track, plays.get(track) + 1);
      }
      const min = Math.min(...plays.values());
      let pool = tracks.filter(track => plays.get(track.file) === min);
      const last = history.at(-1)?.track || original;
      if (pool.length > 1) pool = pool.filter(track => track.file !== last);
      choice = {track: pool[randomInt(pool.length)].file, theme: history.length % 3 === 0 ? 'dark' : 'light'};
      db.prepare('INSERT INTO reel_variations(day,track,theme) VALUES (?,?,?)').run(day,choice.track,choice.theme);
    }
    db.exec('COMMIT');
    return {track: choice.track, theme: choice.theme};
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

module.exports = { tracks, original, musicPath, reserveVariation };

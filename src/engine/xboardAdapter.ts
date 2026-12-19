/**
 * Wrap a line-oriented XBoard/CECP JavaScript Worker in the UCI interface used by OpenChess.
 * The imported worker must be self-contained, accept string commands via postMessage, emit
 * string protocol lines via postMessage, and advertise setboard=1 and ping support.
 */
export function xboardWorkerSource(engineSource: string): string {
  const embedded = JSON.stringify(engineSource)
  return `
const childSource = ${embedded};
const childUrl = URL.createObjectURL(new Blob([childSource], { type: 'text/javascript' }));
const child = new Worker(childUrl);
URL.revokeObjectURL(childUrl);

const features = Object.create(null);
let handshaking = false;
let readyPing = null;
let pingId = 0;
let searching = false;
let usermove = false;

function send(line) { self.postMessage(line); }
function command(line) { child.postMessage(line); }
function parseFeatures(line) {
  const body = line.replace(/^feature\\s+/, '');
  for (const match of body.matchAll(/([a-zA-Z0-9_]+)=(".*?"|[^\\s]+)/g)) {
    features[match[1]] = match[2].replace(/^"|"$/g, '');
  }
}

child.onmessage = (event) => {
  const raw = typeof event.data === 'string'
    ? event.data
    : event.data && typeof event.data.line === 'string'
      ? event.data.line
      : event.data && typeof event.data.text === 'string'
        ? event.data.text
        : '';
  const line = raw.trim();
  if (!line) return;

  if (line.startsWith('feature ')) {
    parseFeatures(line);
    if (/\\bdone=1\\b/.test(line)) {
      handshaking = false;
      usermove = features.usermove === '1';
      send('uciok');
    }
    return;
  }

  const pong = /^pong\\s+(\\d+)/.exec(line);
  if (pong && readyPing === Number(pong[1])) {
    readyPing = null;
    send('readyok');
    return;
  }

  if (!searching) return;
  const move = /^move\\s+([a-h][1-8][a-h][1-8][qrbn]?)/i.exec(line);
  if (move) {
    searching = false;
    send('bestmove ' + move[1].toLowerCase());
  } else if (/^(resign|1-0|0-1|1\\/2-1\\/2)(?:\\s|$)/.test(line)) {
    searching = false;
    send('bestmove (none)');
  }
};

child.onerror = (event) => {
  send('info string XBoard engine worker failed: ' + (event.message || 'unknown error'));
};

self.onmessage = (event) => {
  const input = typeof event.data === 'string' ? event.data.trim() : '';
  if (!input) return;

  if (input === 'uci') {
    handshaking = true;
    command('xboard');
    command('protover 2');
    return;
  }

  if (input === 'isready') {
    const id = ++pingId;
    readyPing = id;
    command('ping ' + id);
    return;
  }

  if (input === 'ucinewgame') {
    searching = false;
    command('new');
    command('force');
    return;
  }

  if (input === 'stop') {
    if (searching) {
      searching = false;
      command('?');
      send('bestmove (none)');
    }
    return;
  }

  if (input === 'quit') {
    command('quit');
    child.terminate();
    return;
  }

  if (input.startsWith('setoption name ')) {
    // XBoard options use "option name=value"; unsupported UCI-only options are ignored.
    const match = /^setoption name (.+?) value (.+)$/.exec(input);
    if (match) command('option ' + match[1] + '=' + match[2]);
    return;
  }

  if (input.startsWith('position fen ')) {
    searching = false;
    const body = input.slice('position fen '.length);
    const split = body.split(' moves ');
    const fen = split[0].trim();
    if (features.setboard !== '1') {
      send('info string This XBoard engine must advertise feature setboard=1 to accept positions.');
      return;
    }
    command('force');
    command('setboard ' + fen);
    const moves = split[1] ? split[1].trim().split(/\\s+/).filter(Boolean) : [];
    for (const move of moves) command(usermove ? 'usermove ' + move : move);
    return;
  }

  if (input.startsWith('go ')) {
    const movetime = /\\bmovetime\\s+(\\d+)/.exec(input);
    const depth = /\\bdepth\\s+(\\d+)/.exec(input);
    if (movetime) command('st ' + Math.max(0.01, Number(movetime[1]) / 1000));
    if (depth) command('sd ' + Math.max(1, Number(depth[1])));
    searching = true;
    command('go');
  }
};
`;
}
